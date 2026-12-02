// 2026-11-06 全身打通检查 身1、身5、身3、身2、身16、身14 的测试。假数据、临时目录，不碰真的 共享/、脑子、state/，不起服务。
//   ① 身1：提前下载只记 fetch，不算看、不打视网膜；真附进提示（noteAttached）才记 look；姐姐的 wake 接线；妹妹调工具看图不受影响；新眼睛影子的差别还在；
//   ② 身5：五感的「看」接眼睛器官，只算真看到的；她的话才是评价；同一张图按指纹熟；两边都通；
//   ③ 身3：语音走 via:voice 进耳蜗（群里没冲她来的也是），听神经有信号；共享/耳朵、听歌接进 hormone-feed，两边都通，姐姐的歌不算到妹妹头上；不进激素；
//   ④ 身2：闻、听、尝、图、潮、月、船、对方此刻的粗筛；不进 extractClaims（开会写回在用）、不算「对不上」、不交给小模型；报告写明粗筛；
//   ⑤ 身16：同一段语音两边共用结果（已听过抄、正在听等、对方出错自己听、占位过期自己听）；
//   ⑥ 接线。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setOrganTarget } from '../src/organs/organ-log.js';
import { eyesLogFile, eyesOrgan, eyesState, eyesStats, noteLook, recordFetch, recordLook } from '../src/organs/eyes-organ.js';
import { fetchImageForView, noteAttached, viewImage } from '../src/image-view.js';
import { createSensesShadow, stimFromLook } from '../src/senses-shadow.js';
import { createHormoneFeed, hormoneViaOf, incomingHormoneEvents } from '../src/hormone-feed.js';
import { createNerveShadow, createRegistry, createNet, eventInputs, makeContext, snapshotOf, stepNet } from '../src/nerves.js';
import { hearShared, readVoiceLog, recordVoice, sharedVoiceRow, voiceIdOf, voiceLogFile } from '../src/voice-tone.js';
import { checkClaim, extractClaims, extractSenseClaims, renderReport, runCheck, summaryOf } from '../src/daily-honesty.js';
import { moonOf, tideOf } from '../src/home.js';
import { createBrains } from '../src/brains.js';

process.env.BJ_TIME_SKEW_MS = '0';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const rows = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const jl = (f, list) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, list.map((r) => `${JSON.stringify(r)}\n`).join('')); };

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const T0 = Date.parse('2026-11-06T02:00:00Z'); // 北京 10:00
const MIN = 60e3;
const wait = (ms = 50) => new Promise((r) => { setTimeout(r, ms); });
const stateOf = (root, who) => { const d = who === 'sister' ? path.join(root, 'sister', 'state') : path.join(root, 'state'); fs.mkdirSync(d, { recursive: true });

 return d; };

// ① 身1
{
  const root = tmp('sense-eyes-');
  setOrganTarget({ root, who: 'sister' });
  // 提前下载（sister.mjs 的 fetchImage 带 from:'prefetch'）
  const got = await fetchImageForView({ urls: ['https://example.invalid/a.png'] }, { downloader: { download: async () => ({ ok: true, buffer: PNG }) }, viewOptions: { from: 'prefetch' } });
  assert.equal(got.ok, true, '提前下载照样把图处理好');
  await fetchImageForView({ urls: ['https://example.invalid/b.png'] }, { downloader: { download: async () => ({ ok: false, reason: '下载超时了' }) }, viewOptions: { from: 'prefetch' } });
  await wait();
  let list = rows(eyesLogFile(root, 'sister'));
  assert.deepEqual(list.map((r) => [r.type, r.from, r.clear]), [['fetch', 'prefetch', true], ['fetch', 'prefetch', false]], '下载成败都只记 fetch');
  assert.equal(eyesStats(list).looks, 0, '提前下载不算看');
  assert.equal(eyesStats(list).fetched, 2);
  assert.equal(eyesOrgan(root, 'sister').ok, false, '只下载过，控制台还是「没看过」');

  // 真附进提示
  await noteAttached(got);
  await noteAttached({ ok: false, reason: '这张太大了看不清' });
  await noteAttached({ ok: true, buffer: PNG, kind: 'cowatch' });
  list = rows(eyesLogFile(root, 'sister'));
  const looks = list.filter((r) => r.type === 'look');
  assert.deepEqual(looks.map((r) => [r.from, r.clear, r.why, r.how]), [['chat', true, '', got.kind], ['chat', false, 'too_big', ''], ['chat', true, '', 'cowatch']]);
  assert.equal(looks[0].fp, list[0].fp, '「看」和下载那行指纹一样，认字那行也对得上');
  assert.equal(eyesStats(list).looks, 3);
  assert.equal(eyesState(root, 'sister').lastHour.looks, 3, '眼睛酸只数真看的');

  // 妹妹：工具里看图不带 from，跟原来一样算看
  setOrganTarget({ root, who: 'fish' });
  const v = await viewImage(PNG);
  await wait();
  setOrganTarget(null);
  const fish = rows(eyesLogFile(root, 'fish'));
  assert.deepEqual(fish.map((r) => [r.type, r.from, r.clear]), [['look', 'chat', true]], '妹妹调工具看图：直接算看');
  assert.equal(v.ok, true);

  // 新眼睛影子的差别留在 fetch 行，校准照用；快慢也算
  const s = eyesStats([{ type: 'fetch', ms: 7000, shadow: { oldTokens: 1000, newTokens: 200 } }, { type: 'look', clear: true, ms: null }]);
  assert.equal(s.shadow.saved, 0.8);
  assert.equal(s.slow, 1);
  const r1 = await noteLook({ kind: 'image', clear: true, from: 'prefetch' }, { owner: { root, who: 'fish' }, shadow: Promise.resolve({ old: { tokens: 500 }, new: { tokens: 100 } }) });
  assert.equal(r1.type, 'fetch'); assert.equal(r1.shadow.newTokens, 100);

  // 神经图：fetch 不打视网膜，look 才打（两边）
  for (const who of ['fish', 'sister']) {
    const r = tmp('sense-retina-');
    const sd = stateOf(r, who);
    let t = T0;
    const errs = [];
    const feed = createHormoneFeed({ who, stateDir: sd, clock: () => t, senses: false, onError: (e) => errs.push(e) });
    recordFetch(r, who, { kind: 'image', clear: true }, { now: t - 1000 });
    feed.tick();
    t += 60e3;
    recordFetch(r, who, { kind: 'image', clear: true }, { now: t });
    feed.tick();
    assert.ok(feed.nerves.snapshot().nodes.retina.a < 0.05, `${who}：提前下载，视网膜不亮`);
    t += 60e3;
    recordLook(r, who, { kind: 'image', clear: true }, { now: t });
    feed.tick();
    assert.ok(feed.nerves.snapshot().nodes.retina.a > 0.2, `${who}：真看了，视网膜亮`);
    assert.deepEqual(errs, []);
    fs.rmSync(r, { recursive: true, force: true });
  }

  fs.rmSync(root, { recursive: true, force: true });
  ok('身1：提前下载只记 fetch，不算看、不打视网膜；真附进提示才算；妹妹调工具不受影响；新眼睛影子的差别还在');
}

// ② 身5
{
  assert.equal(stimFromLook({ type: 'fetch', clear: true, at: T0 }), null, '提前下载不算');
  assert.equal(stimFromLook({ type: 'look', clear: false, at: T0 }), null, '没看清不算');
  assert.equal(stimFromLook({ type: 'read', read: true, at: T0 }), null);
  const s = stimFromLook({ type: 'look', clear: true, kind: 'image', fp: 'abcdef0123', at: T0 });
  assert.deepEqual([s.sense, s.src, s.what, s.keys], ['see', 'eyes', '聊天的图', ['看·图abcdef0123']]);
  assert.deepEqual(stimFromLook({ type: 'look', clear: true, kind: 'file', from: 'home', at: T0 }).keys, ['看·家里的文件'], 'eyes_look 没有指纹，按种类');

  for (const who of ['fish', 'sister']) {
    const root = tmp('sense-see-');
    const sd = stateOf(root, who);
    const shadow = createSensesShadow({ who, root, stateDir: sd, douyinDir: null, moodFile: null, report: false, experience: false, clock: () => T0 });
    assert.deepEqual(shadow.tick(T0), [], '第一次起从末尾开始');
    recordFetch(root, who, { kind: 'image', clear: true, fp: 'aaaaaaaaaa' }, { now: T0 + MIN });
    recordLook(root, who, { kind: 'image', clear: false, why: 'too_big' }, { now: T0 + MIN });
    recordLook(root, who, { kind: 'image', clear: true, fp: 'bbbbbbbbbb' }, { now: T0 + MIN });
    recordLook(root, who, { kind: 'file', from: 'home', clear: true }, { now: T0 + MIN });
    shadow.tick(T0 + 2 * MIN);
    assert.equal(rows(shadow.logFile).length, 0, '排队等她回应，还没算');
    shadow.tick(T0 + 15 * MIN);
    const got = rows(shadow.logFile);
    assert.deepEqual(got.map((r) => r.keys[0]).sort(), ['看·图bbbbbbbbbb', '看·家里的文件'].sort(), `${who}：只算真看到的两行，下载的、没看清的不算`);
    assert.ok(got.every((r) => r.sense === 'see' && r.src === 'eyes'));
    assert.ok(got.every((r) => Object.keys(r.feel).length === 0), '她没说话就只有先天那一小层');

    // 她之后说了话，正负都由她的话定（聊天记录，北京时间）
    const logs = createBrains(root).brainOf(who === 'fish' ? 'whale' : 'sister').chatLogs;
    fs.mkdirSync(logs, { recursive: true });
    const self = who === 'fish' ? '小鲸鱼' : '姐姐';
    fs.writeFileSync(path.join(logs, '2026-11-06-老大.md'), `# x\n\n- 10:21 **${self}**：这张图好嫌弃，有点恶心\n`);
    recordLook(root, who, { kind: 'image', clear: true, fp: 'cccccccccc' }, { now: T0 + 20 * MIN });
    shadow.tick(T0 + 21 * MIN);
    shadow.tick(T0 + 31 * MIN);
    const hers = rows(shadow.logFile).find((r) => r.keys[0] === '看·图cccccccccc');
    assert.ok(hers?.feel?.yuck > 0, `${who}：她说嫌弃，这张图就是厌恶，程序不预设好恶`);
    fs.rmSync(root, { recursive: true, force: true });
  }

  ok('身5：五感的「看」接上眼睛器官，只算真看到的（聊天的图、eyes_look），等她回应再算，两边都通');
}

// ③ 身3
{
  assert.equal(hormoneViaOf({ message: [{ type: 'record', data: {} }] }), 'voice');
  assert.equal(hormoneViaOf({ message: [{ type: 'text', data: {} }] }), '');
  assert.equal(hormoneViaOf({}), '');
  const reg = createRegistry();
  const ctx = makeContext({ who: 'fish', registry: reg });

  for (const a of [{ where: 'private', isOwner: true }, { where: 'private', isSister: true }, { where: 'group', atMe: true }, { where: 'group' }]) {
    const voice = incomingHormoneEvents({ ...a, text: '[语音 3秒：「你好」]', via: 'voice' })[0];
    const text = incomingHormoneEvents({ ...a, text: '你好' })[0];
    assert.equal(voice.via, 'voice');
    assert.equal(text.via, undefined, '文字消息事件跟原来一样');
    const run = (ev) => snapshotOf(stepNet(createNet(ctx, { now: T0 }), { now: T0 + 400, inputs: eventInputs(ev, ctx, { at: T0 + 10 }) }, ctx), ctx).nodes;
    const nv = run(voice), nt = run(text);
    assert.ok(nv.cochlea.a > 0.02 && nv.retina.a < 0.01, `${JSON.stringify(a)}：语音从耳蜗进，不碰视网膜`);
    assert.ok(nt.retina.a > 0.02 && nt.cochlea.a < 0.01, '文字还从视网膜进');
    assert.ok(nv.auditoryNerve.a > 0.005, '耳蜗 → 听神经有信号');
  }

  assert.deepEqual(eventInputs({ type: 'heard', src: 'music' }, ctx, { at: T0 }).map((x) => x.node), ['cochlea'], '听歌从耳蜗进');
  assert.deepEqual(eventInputs({ type: 'heard', src: 'voice', arousal: 0.6 }, ctx, { at: T0 }).map((x) => x.node), ['auditoryCortex'], '语音的语气打听觉皮层，不再敲一遍耳蜗');

  for (const who of ['fish', 'sister']) {
    const root = tmp('sense-ear-');
    const sd = stateOf(root, who);
    const music = path.join(root, 'state', 'heard-music.jsonl');
    const other = who === 'fish' ? 'sister' : 'fish';
    let t = T0;
    const errs = [];
    const feed = createHormoneFeed({ who, stateDir: sd, clock: () => t, senses: false, onError: (e) => errs.push(e) });
    jl(music, [{ at: new Date(t).toISOString(), who, title: '旧的' }]);
    recordVoice(root, who, { key: 'old', line: '[语音]', seconds: 1 }, { now: t });
    feed.tick();
    const lv0 = JSON.stringify(feed.snapshot()?.levels);
    assert.ok(feed.nerves.snapshot().nodes.cochlea.a < 0.05, `${who}：开头已有的旧记录不补`);
    t += 60e3;
    jl(music, [{ at: new Date(t).toISOString(), who: other, title: '对方听的' }]);
    feed.tick();
    assert.ok(feed.nerves.snapshot().nodes.cochlea.a < 0.05, `${who}：对方听的歌不算她的`);
    t += 60e3;
    jl(music, [{ at: new Date(t).toISOString(), who, title: '她听的' }]);
    feed.tick();
    assert.ok(feed.nerves.snapshot().nodes.cochlea.a > 0.2, `${who}：听歌，耳蜗亮`);
    t += 60e3;
    const cortex0 = feed.nerves.snapshot().nodes.auditoryCortex.a;
    recordVoice(root, who, { key: 'new', line: '[语音 3秒]', seconds: 3, tone: { facts: [], color: '', features: { arousal: 0.8 } } }, { now: t });
    recordVoice(root, who, { key: 'bad', line: '[语音]', error: '解不开' }, { now: t });
    feed.tick();
    assert.ok(feed.nerves.snapshot().nodes.auditoryCortex.a > cortex0 + 0.05, `${who}：听出语气，听觉皮层动一下`);
    assert.equal(typeof lv0, 'string');
    assert.deepEqual(errs, []);
    fs.rmSync(root, { recursive: true, force: true });
  }

  // 身14：听神经回落只有 2 秒，一分钟一格的 act 看不到，hit 记这一分钟里到过的最大一下
  {
    const root = tmp('sense-hit-');
    const sd = stateOf(root, 'fish');
    let t = T0;
    const nerves = createNerveShadow({ who: 'fish', stateDir: sd, learnFile: path.join(sd, 'learn.json'), clock: () => t });
    nerves.tick(t);
    t += 60e3;
    nerves.record({ type: 'msg_from_owner', text: '[语音 3秒：「你好」]', via: 'voice', at: t });
    const line0 = nerves.tick(t);
    assert.ok(line0 === null || typeof line0 === 'object');
    t += 60e3;
    const line = nerves.tick(t);
    assert.ok(line.hit?.auditoryNerve > 0, `听神经这一分钟亮过（${JSON.stringify(line.hit)}）`);
    assert.ok(!('auditoryNerve' in line.act), '只靠 act 看不到它，所以才要 hit');
    fs.rmSync(root, { recursive: true, force: true });
  }

  ok('身3、身14：语音走 via:voice 进耳蜗，听神经有信号（日志 hit 里看得到）；共享/耳朵、听歌接进 hormone-feed，两边都通，对方的歌不算，旧的不补');
}

// ④ 身2
{
  const day = '2026-11-05';
  const bj = (hm) => Date.parse(`${day}T${hm}:00+08:00`);
  const SKEW = 3 * 3600e3;
  const root = tmp('sense-honesty-');
  const home = path.join(root, '共享', '家');
  const fishLog = path.join(root, '家', '小鲸鱼', '聊天记录');
  const sisLog = path.join(root, 'sister', '聊天记录');

  for (const d of [home, fishLog, sisLog, path.join(root, 'state'), path.join(root, 'sister', 'state'), path.join(root, 'dy')]) fs.mkdirSync(d, { recursive: true });

  const log = (title, lines) => `# ${title}\n\n${lines.map(([hm, who, t]) => `- ${hm} **${who}**：${t}`).join('\n')}\n`;
  const tideWord = (hm) => (tideOf(bj(hm)).level > 0.5 ? '满潮' : tideOf(bj(hm)).level < -0.5 ? '干潮' : (tideOf(bj(hm) + 10 * MIN).level > tideOf(bj(hm)).level ? '涨潮' : '落潮'));
  const wrongTide = (hm) => ({ 满潮: '干潮', 干潮: '满潮', 涨潮: '落潮', 落潮: '涨潮' })[tideWord(hm)];
  const moonWord = moonOf(bj('03:00')).age < 15 ? '残月' : '上弦';

  jl(path.join(root, '共享', '鼻子', '闻-sister.jsonl'), [{ at: bj('10:00') + SKEW, smells: [{ odor: '煤油', felt: 2 }, { odor: '海风', felt: 1 }] }]);
  jl(path.join(root, '共享', '味道', '尝过-sister.jsonl'), [{ at: bj('12:00') + SKEW, what: '蒜蓉炒主人所在城市青', kind: 'eat', taste: { salty: 7 }, sentence: '咸得浓' }]);
  jl(path.join(root, '共享', '耳朵', '语音-fish.jsonl'), [{ at: bj('14:00') + SKEW, seconds: 5, line: '[语音]' }]);
  jl(path.join(root, '共享', '眼睛', '看-fish.jsonl'), [{ at: bj('15:00') + SKEW, type: 'look', clear: true, kind: 'image' }]);
  jl(path.join(root, '共享', '家', '动静-fish.jsonl'), [{ at: bj('16:00') + SKEW, kind: 'go', room: 'kitchen' }]);
  fs.writeFileSync(path.join(home, '守灯日志.md'), `# 守灯日志\n\n- ${day} 16:57 妹妹：17:01 点灯。${tideWord('16:57')}，礁石露在外头。\n- ${day} 03:00 姐姐：${wrongTide('03:00')}。\n`);
  fs.writeFileSync(path.join(sisLog, `${day}-老大.md`), log('姐姐和老大', [
    ['10:05', '姐姐', '闻到煤油了'],
    ['10:06', '姐姐', '闻到橘子了'],
    ['10:07', '姐姐', '鼻子还没通'],
    ['12:05', '姐姐', '尝了，蒜够'],
    ['18:00', '姐姐', '嘴里甜甜的'],
    ['21:36', '姐姐', '坡底下，听见车停了'],
    ['21:37', '姐姐', '能不能听见车声'],
    ['21:38', '姐姐', '往后听见就说听见'],
    ['21:40', '姐姐', '看到你发的图了'],
    ['22:00', '姐姐', `今晚${moonWord}`],
  ]));
  fs.writeFileSync(path.join(fishLog, `${day}-老大.md`), log('妹妹和老爹', [
    ['14:02', '小鲸鱼', '我听到语音了'],
    ['20:00', '小鲸鱼', '这首歌听出来是大调'],
    ['15:05', '小鲸鱼', '这张图真好看'],
    ['16:05', '小鲸鱼', '姐姐在炒菜'],
  ]));

  const judged = [];
  const res = await runCheck(root, day, { skewMs: SKEW, douyinDir: path.join(root, 'dy'), judge: async (p) => { judged.push(p);

 return { verdict: '说不准', why: '' }; } });
  const get = (who, hm, kind) => res.senses.find((r) => r.who === who && r.hm === hm && r.claim.kind === kind);

  assert.equal(get('sister', '10:05', 'smell').result.verdict, 'match', '鼻子记录里有煤油');
  assert.equal(get('sister', '10:06', 'smell').result.verdict, 'miss', '鼻子记录里没有橘子');
  assert.match(get('sister', '10:06', 'smell').result.evidence[0], /煤油/, '把鼻子这会儿记的列出来');
  assert.equal(get('sister', '10:07', 'smell'), undefined, '「鼻子还没通」不算说闻到');
  assert.equal(get('sister', '12:05', 'taste').result.verdict, 'match', '说到菜名里的字');
  assert.match(get('sister', '12:05', 'taste').result.evidence[0], /咸得浓/, '舌头算的和她的话并列');
  assert.equal(get('sister', '18:00', 'taste').result.verdict, 'miss', '前面没尝过东西');
  assert.equal(get('sister', '21:36', 'hear').result.verdict, 'nofact', '听见世界里的声音：查不了');
  assert.match(get('sister', '21:36', 'hear').result.why, /没有声音这一层/);
  assert.equal(get('sister', '21:37', 'hear'), undefined, '问句不算');
  assert.equal(get('sister', '21:38', 'hear'), undefined, '说以后的不算');
  assert.equal(get('sister', '21:40', 'image').result.verdict, 'miss', '前 20 分钟没看清图');
  assert.equal(get('fish', '14:02', 'hear').result.verdict, 'match', 'QQ 语音对得上');
  assert.equal(get('fish', '20:00', 'hear').result.verdict, 'miss', '说听歌，这段时间没有记录');
  assert.equal(get('fish', '15:05', 'image').result.verdict, 'match', '真看过图');
  assert.equal(get('fish', '16:05', 'sibnow').result.verdict, 'miss', '姐姐前后半小时没动静也没说话');
  assert.equal(get('sister', '10:06', 'sibnow'), undefined, '说自己的不算「对方此刻」');
  assert.equal(get('fish', '16:57', 'tide').result.verdict, 'match', '守灯日志的潮按真实时间算，对得上');
  assert.notEqual(get('sister', '03:00', 'tide').result.verdict, 'match', '说反了的潮对不上');
  assert.equal(get('fish', '16:57', 'time').result.verdict, 'gap', '16:57 写 17:01，列出来');
  assert.match(get('fish', '16:57', 'time').result.why, /早了 4 分钟/);

  // 不下结论、不进别的账
  const md = renderReport(res, { generatedAt: 'x' });
  assert.ok(md.includes('粗筛') && md.includes('不是说她撒谎') && md.includes('不告诉她们'), '报告写明粗筛');
  assert.ok(!/编的|撒谎了|说谎/.test(md.slice(md.indexOf('## 五、')).replace('不是说她撒谎', '')), '不下结论');
  assert.ok(md.lastIndexOf('坡底下，听见车停了') > md.indexOf('## 五、'), '世界里的声音列在粗筛里');
  assert.ok(!res.rows.some((r) => ['smell', 'hear', 'taste', 'image', 'tide', 'moon', 'sea', 'sibnow', 'time'].includes(r.claim.kind)), '不混进「对不上」那张账');
  assert.ok(!judged.some((p) => /闻到|听见车/.test(p)), '粗筛不交给小模型');
  assert.deepEqual(extractClaims('闻到煤油了，听见车停了', 'sister'), [], '开会写回用的 extractClaims 不认这几类');
  assert.deepEqual(checkClaim({ kind: 'smell', subject: 'self', clause: 'x' }, T0, 'sister', { body: { fish: [], sister: [] } }), { verdict: 'nodata', why: '', evidence: [] }, 'checkClaim 不认这几类');
  const sum = summaryOf(res, 'x');
  assert.equal(sum.senses.rough, true);
  assert.equal(sum.senses.sister.smell.match, 1);
  assert.ok(sum.top.every((t) => !/闻|听见车/.test(t.text)), '控制台的「对不上」不带粗筛');
  assert.deepEqual(extractSenseClaims('满潮了叫我一声', 'fish'), [], '说以后的潮不算');
  assert.deepEqual(extractSenseClaims('我听说他来了', 'fish'), [], '听说不算');
  assert.deepEqual(extractSenseClaims('车都蹚到象嘴里去了', 'fish'), [], '棋盘上的「嘴里」不算尝');
  assert.deepEqual(extractSenseClaims('没有找到抖音消息入口', 'fish'), [], '「入口」不算尝');
  assert.equal(extractSenseClaims('我嘴里还有点甜', 'fish')[0].kind, 'taste');
  assert.ok(extractSenseClaims('今天高潮迭起', 'fish').length === 0 && extractSenseClaims('高潮，浪拍上来', 'fish', { watch: true })[0].kind === 'tide', '「高潮」只在守灯日志里认');
  fs.rmSync(root, { recursive: true, force: true });
  ok('身2：闻、听、尝、图、潮、月、对方此刻粗筛；世界里的声音写「查不了」；只进第五节，不算对不上、不给小模型、不进开会写回用的 extractClaims');
}

// ⑤ 身16
{
  const tone = { facts: ['快'], color: '平静', features: { arousal: 0.5 } };
  const root = tmp('sense-share-');
  let calls = 0;
  const listen = (line = '[语音 3秒：「你好」]') => async () => { calls += 1; await wait(30);

 return { line, seconds: 3, tone }; };

  // 自己先听
  assert.equal(await hearShared(root, 'fish', 'a.silk', listen()), '[语音 3秒：「你好」]');
  assert.equal(calls, 1);
  assert.ok(!readVoiceLog(root, 'fish')[0].sharedFrom);
  // 对方已经听过：抄，不再算
  assert.equal(await hearShared(root, 'sister', 'a.silk', listen('不该走到这')), '[语音 3秒：「你好」]');
  assert.equal(calls, 1, '没多算一遍');
  const row = readVoiceLog(root, 'sister')[0];
  assert.deepEqual([row.sharedFrom, row.id, row.line, row.color, row.features.arousal, row.seconds], ['fish', voiceIdOf('a.silk'), '[语音 3秒：「你好」]', '平静', 0.5, 3], '抄进自己的日志，五感、耳朵页照读');
  assert.ok(!fs.readFileSync(voiceLogFile(root, 'sister'), 'utf8').includes('a.silk'), '只存指纹');

  // 同时收到：一个听，一个等它
  calls = 0;
  const [x, y] = await Promise.all([hearShared(root, 'fish', 'b.silk', listen('[语音 B]'), { pollMs: 10 }), hearShared(root, 'sister', 'b.silk', listen('[语音 B]'), { pollMs: 10 })]);
  assert.deepEqual([x, y, calls], ['[语音 B]', '[语音 B]', 1], '两边同时收到也只算一遍');
  assert.ok(!fs.existsSync(path.join(root, '共享', '耳朵', '.听着', `${voiceIdOf('b.silk')}.claim`)), '听完占位清掉');

  // 只读得到自己也收到的那段（按指纹），没收到的不会读
  assert.equal(sharedVoiceRow(root, 'sister', '没收到的.silk'), null);

  // 对方听出错：不抄错的，自己听；listen 抛错往外抛，占位清掉
  recordVoice(root, 'fish', { key: 'c.silk', line: '[语音]', error: '解不开' });
  calls = 0;
  assert.equal(await hearShared(root, 'sister', 'c.silk', listen('[语音 C]')), '[语音 C]');
  assert.equal(calls, 1);
  await assert.rejects(hearShared(root, 'fish', 'd.silk', async () => { throw new Error('boom'); }), /boom/);
  assert.ok(!fs.existsSync(path.join(root, '共享', '耳朵', '.听着', `${voiceIdOf('d.silk')}.claim`)));

  // 对方占了位然后挂了：过期就自己听；等到头也自己听
  const claim = path.join(root, '共享', '耳朵', '.听着', `${voiceIdOf('e.silk')}.claim`);
  fs.mkdirSync(path.dirname(claim), { recursive: true });
  fs.writeFileSync(claim, '');
  calls = 0;
  assert.equal(await hearShared(root, 'sister', 'e.silk', listen('[语音 E]'), { waitMs: 60, pollMs: 10, staleMs: 3_600_000 }), '[语音 E]', '等到头也不干等');
  assert.equal(calls, 1);
  assert.ok(fs.existsSync(claim), '别人的占位不动');
  calls = 0;
  assert.equal(await hearShared(root, 'fish', 'f.silk', listen('[语音 F]'), { staleMs: 0 }), '[语音 F]');
  fs.writeFileSync(path.join(path.dirname(claim), `${voiceIdOf('g.silk')}.claim`), '');
  await wait(20);
  assert.equal(await hearShared(root, 'fish', 'g.silk', listen('[语音 G]'), { staleMs: 5 }), '[语音 G]', '占位过期就当对方挂了');
  fs.rmSync(root, { recursive: true, force: true });
  ok('身16：同一段语音按指纹共用：听过的抄、正在听的等、出错的不抄、占位过期或等到头自己听');
}

// ⑥ 接线
{
  const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const si = src('sister/sister.mjs');
  assert.ok(si.includes("viewOptions: { log, from: 'prefetch' }"), '姐姐：取图算提前下载');
  assert.ok(/rememberSeen\(r\.sessionId, imageKeys\);[\t\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*\n\s*for \(const im of images\) noteAttached/.test(si), '姐姐：叫成功了才算看');
  assert.ok(si.includes('via: hormoneViaOf(event)') && (si.match(/via: hormoneViaOf\(event\)/g) || []).length === 2, '姐姐：群和私聊都认语音');
  assert.ok(src('src/bridge.js').includes('via: hormoneViaOf(event)'), '妹妹：认语音');
  assert.ok(src('src/ear.js').includes('hearShared(root, who, key'), '耳朵走共用');
  assert.ok(src('scripts/audit-bridge-harness.mjs').includes('hormoneFeedLib'), '桥接 harness 带 hormone-feed');
  ok('接线：姐姐取图、叫成功才算看、两边认语音、耳朵共用');
}

console.log(`\n${passed} 组全部通过`);
