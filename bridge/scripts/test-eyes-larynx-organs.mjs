// 2026-11-05 眼睛、声带做成正经器官（src/organs/）的测试。全用假数据、临时目录，不碰真的 共享/、不起服务、不碰 Edge。
//   ① 眼睛记账：看 / 认字两行、原因代码、不记原文和号码、统计（看清比例、认出字、对上梗、慢、影子省多少）；
//   ② 四块真的报上来：viewImage（看清 / 不是图）、fetchImageForView（没下下来）、认字 hintsFor（指纹对得上、不带字）、eyes_look；
//   ③ 声带记账：现场合成 / 缓存 / 库里的、多长（wav 头）、verified、被上限挡、服务开着没、等了多久；今天几句、离上限还剩多少；
//   ④ 身体影子：困了 / 欠觉 / 看多了眼睛花，睡着闭眼；说多了嗓子累，发炎 / 着凉嗓子哑（读 physio-<who>.json，姐妹各读各的）；
//   ⑤ 神经图：看清 / 看不清 / 认出字 → 视网膜 / 语言区；声带节点接在运动皮层后面，发声点亮；hormone-feed 每分钟取走新行，旧的不补；
//   ⑥ 汇总：buildSummary 里 eyes、larynx 两个点，格式跟别的器官一样，没数据写「还没有数据」；
//   ⑦ 接线：各处真的调了门面，原来的 import 没删。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setOrganTarget, cleanReason, fingerprint, bjDayStart } from '../src/organs/organ-log.js';
import { recordLook, recordRead, eyesStats, eyesState, eyesOrgan, eyesBody, whyOf, shadowDiff, noteLook, eyesLogFile } from '../src/organs/eyes-organ.js';
import { beginUtterance, recordUtterance, larynxState, larynxOrgan, larynxBody, remainingOf, blockedOf, wavSeconds, secondsFromDetail, larynxLogFile, voiceServiceUp } from '../src/organs/larynx-organ.js';
// 2026-11-06：这里的时间都是「没有偏差」的假钟；organ-log 的 bjDayStart 现在默认读活的 state/clock-skew.json 扣偏差，测试里钉成 0。
process.env.BJ_TIME_SKEW_MS = '0';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const T0 = Date.parse('2026-11-05T12:00:00Z');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const QQ = '123456789';

// ① 眼睛记账
{
  const root = tmp('eyes-organ-');
  assert.equal(whyOf('这张太大了看不清'), 'too_big');
  assert.equal(whyOf('下载超时了'), 'download');
  assert.equal(whyOf('这不是能看的图片格式'), 'format');
  assert.equal(whyOf('视频抽帧失败'), 'extract');
  assert.equal(whyOf(''), '');
  const fp = fingerprint(PNG);
  recordLook(root, 'fish', { kind: 'image', clear: true, how: 'original', frames: 1, ms: 120, fp, shadow: { oldTokens: 1000, newTokens: 300 } }, { now: T0 });
  recordLook(root, 'fish', { kind: 'anim', clear: true, how: 'sheet', frames: 6, ms: 7000, fp: 'abcdef0123' }, { now: T0 + 1 });
  recordLook(root, 'fish', { kind: 'video', clear: false, why: 'download', ms: 40000 }, { now: T0 + 2 });
  recordLook(root, 'fish', { kind: 'image', clear: false, why: `链接 https://x.qq.com/a?b=${QQ} 下载超时` }, { now: T0 + 3 });
  recordRead(root, 'fish', { fp, read: true, match: 'book', ms: 800 }, { now: T0 + 4 });
  recordRead(root, 'fish', { fp: 'abcdef0123', read: false, ms: 800 }, { now: T0 + 5 });
  const text = fs.readFileSync(eyesLogFile(root, 'fish'), 'utf8');
  assert.ok(!text.includes(QQ) && !text.includes('http'), '不记号码、链接');
  const rows = text.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows[3].why, 'download', '原话换成原因代码');
  const s = eyesStats(rows);
  assert.equal(s.looks, 4); assert.equal(s.clear, 2); assert.equal(s.clearRate, 0.5);
  assert.equal(s.byKind.anim, 1); assert.equal(s.byKind.video, 1);
  assert.equal(s.blurred.download, 2);
  assert.deepEqual([s.read.tried, s.read.gotText, s.read.matched.book], [2, 1, 1]);
  assert.equal(s.slow, 2, '超过 5 秒算慢');
  assert.deepEqual(s.shadow, { n: 1, oldTokens: 1000, newTokens: 300, saved: 0.7 }, '新眼睛影子省了七成');
  assert.equal(rows.find((r) => r.type === 'read' && r.read).fp, rows[0].fp, '「看」和「认字」靠指纹对上');
  assert.deepEqual(shadowDiff({ old: { tokens: 900, frames: 6 }, new: { tokens: 200, frames: 3, ms: 50 } }), { oldTokens: 900, newTokens: 200, oldFrames: 6, newFrames: 3, ms: 50 });
  assert.ok(!JSON.stringify(shadowDiff({ error: `E:\\qq-bridge\\logs\\a.mp4 读不了 ${QQ}` })).includes('qq-bridge'), '影子出错去掉路径');
  ok('眼睛记账：看 / 认字两行，原因只存代码，不记原文、号码、链接；看清比例、认出字、对上梗、慢、影子省多少都算得出');

  // noteLook：等影子看完把差别带上；认不出是谁的进程就不记
  const r0 = await noteLook({ kind: 'image', clear: true }, { owner: null });
  assert.equal(r0, null, '认不出是谁就不记');
  const r1 = await noteLook({ kind: 'image', clear: true }, { owner: { root, who: 'sister' }, shadow: Promise.resolve({ old: { tokens: 500 }, new: { tokens: 100 } }) });
  assert.equal(r1.shadow.newTokens, 100);
  assert.ok(fs.existsSync(eyesLogFile(root, 'sister')) && fs.readFileSync(eyesLogFile(root, 'fish'), 'utf8').split('\n').length === 7, '姐姐记在她自己那份');
  fs.rmSync(root, { recursive: true, force: true });
  ok('noteLook：等新眼睛影子看完一起记；姐妹各存各的；认不出进程不记');
}

// ② 四块真的报上来
{
  const root = tmp('eyes-hooks-');
  setOrganTarget({ root, who: 'fish' });
  const { viewImage, fetchImageForView } = await import('../src/image-view.js');
  const v = await viewImage(PNG);
  assert.equal(v.ok, true);
  await viewImage(Buffer.from('not an image'));
  await fetchImageForView({ urls: ['https://example.invalid/a.png'] }, { downloader: { download: async () => ({ ok: false, reason: '下载超时了' }) } });
  const { createImageMemeHints } = await import('../src/image-text.js');
  const hints = createImageMemeHints({ ocr: { readMany: async (bufs) => bufs.map((b, i) => (i === 0 ? '这是一句很长的梗图上的字' : null)) } });
  const other = Buffer.from(`${PNG.toString('base64')}x`);
  const out = await hintsFor(hints, [v.buffer, other]);
  assert.ok(out[0], '认出字的那张附了一句（提醒可以去查）');
  const { seeFile } = await import('../src/eyes.js');
  const home = tmp('eyes-home-');
  fs.writeFileSync(path.join(home, 'a.png'), PNG);
  const seen = await seeFile('a.png', { roots: [home], lib: { tokens: { imageTokens: () => 100 } } });
  assert.equal(seen[0].type, 'image');
  await seeFile('没有这个.png', { roots: [home] });
  await new Promise((r) => setTimeout(r, 50));
  setOrganTarget(null);
  const text = fs.readFileSync(eyesLogFile(root, 'fish'), 'utf8');
  assert.ok(!text.includes('梗图上的字') && !text.includes('没有这个') && !text.includes('a.png'), '不记图里的字、不记文件名');
  const rows = text.trim().split('\n').map((l) => JSON.parse(l));
  const looks = rows.filter((r) => r.type === 'look');
  assert.deepEqual(looks.map((r) => [r.kind, r.from, r.clear, r.why]), [
    ['image', 'chat', true, ''], ['image', 'chat', false, 'format'], ['image', 'chat', false, 'download'], ['file', 'home', true, ''], ['file', 'home', false, 'other'],
  ]);
  const reads = rows.filter((r) => r.type === 'read');
  assert.deepEqual(reads.map((r) => [r.read, r.match]), [[true, 'search'], [false, '']]);
  assert.equal(reads[0].fp, looks[0].fp, '认字那张的指纹跟看的那张对得上');
  fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true });
  ok('四块都报上来：聊天的图看清 / 不是图 / 没下下来、认字（认出 / 没认出、对上什么）、eyes_look 家里的文件；测试进程不往真的 共享/ 写');
}

async function hintsFor(h, bufs) { return h.hintsFor(bufs, { sessionKey: 'test' }); }

// ③ 声带记账
{
  const root = tmp('larynx-organ-');
  const wav = path.join(root, 'a.wav');
  const rate = 16_000, n = rate * 3 / 2;
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + n * 2, 4); head.write('WAVE', 8); head.write('fmt ', 12); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(n * 2, 40);
  fs.writeFileSync(wav, Buffer.concat([head, Buffer.alloc(n * 2)]));
  assert.equal(wavSeconds(wav), 1.5, 'wav 头算出 1.5 秒');
  assert.equal(wavSeconds(path.join(root, '没有.wav')), null);
  assert.equal(secondsFromDetail('3秒 · 12KB · pcm'), 3); assert.equal(secondsFromDetail('1分05秒'), 65); assert.equal(secondsFromDetail(''), null);
  assert.equal(blockedOf(new Error('语音发送频率超限（每小时最多 10 条），请稍后再试')), 'hour');
  assert.equal(blockedOf('语音发送频率超限（每分钟最多 2 条）'), 'minute');
  assert.equal(blockedOf('这一小时已经发了 6 条语音，先打字吧'), 'hour');
  assert.equal(blockedOf('嗓子没出声'), '');
  assert.equal(await voiceServiceUp('http://127.0.0.1:1', { fetchImpl: async () => { throw new Error('refused'); } }), false, '服务没开');

  let t = T0;
  const owner = { root, who: 'fish' };
  const limit = { perHour: 3, perMinute: 2, scope: 'session' };
  const say = (o, fin) => { const u = beginUtterance({ text: '晚安呀', key: `group:${QQ}`, limit, owner, now: () => t, ...o }); return u; };
  let u = say({});
  u.warm(false); t += 30_000; u.synthesized({ how: 'synth', file: wav }); t += 2000;
  const row1 = u.finish({ sent: true, verified: true });
  assert.equal(u.finish({ sent: true }), null, '一句只记一次');
  assert.deepEqual([row1.source, row1.chars, row1.seconds, row1.sent, row1.verified, row1.warm, row1.waitMs, row1.ms], ['synth', 3, 1.5, true, true, false, 30_000, 32_000]);
  u = say({}); u.warm(true); u.synthesized({ how: 'cache', ms: 5 }); t += 1000; u.finish({ sent: true, verified: false, seconds: 2 });
  say({ source: 'library', text: '' }).finish({ sent: false, error: new Error('语音发送频率超限（每分钟最多 2 条），请稍后再试') });
  say({}).finish({ sent: false, error: new Error(`音频检查失败：E:\\qq-bridge\\audio\\tts\\x.wav 打不开 ${QQ}`) });
  t += 1000;
  say({ key: 'private:555666777' }).finish({ sent: true, blocked: '' });
  const text = fs.readFileSync(larynxLogFile(root, 'fish'), 'utf8');
  assert.ok(!text.includes(QQ) && !text.includes('555666777') && !text.includes('晚安') && !text.includes('qq-bridge'), '不记原话、号码、路径');
  const st = larynxState(root, 'fish', { now: t });
  assert.equal(st.today.said, 3); assert.equal(st.today.tries, 5);
  assert.deepEqual(st.today.bySource, { synth: 2, cache: 1, edge: 0, library: 0 });
  assert.deepEqual(st.today.blocked, { minute: 1 }); assert.equal(st.today.failed, 1);
  assert.deepEqual(st.today.verified, { checked: 2, ok: 1 });
  assert.equal(st.today.coldStarts, 1); assert.equal(st.today.maxWaitMs, 30_000);
  assert.equal(st.today.seconds, 3.5);
  assert.equal(st.limit.remainingHour, 1, '按会话算：群里那个说了 2 句，上限 3，还剩 1');
  assert.equal(st.limit.remainingMinute, 0, '一分钟里那个群说了 2 句，满了');
  const all = remainingOf([{ at: t, sent: true, scope: 'a' }, { at: t, sent: true, scope: 'b' }], { perHour: 6, scope: 'all' }, t);
  assert.equal(all.remainingHour, 4, '姐姐按人算：两句都算');
  assert.equal(remainingOf([], null).remainingHour, null);
  const org = larynxOrgan(root, 'fish', { now: t });
  assert.equal(org.ok, true); assert.equal(org.recent.length, 5); assert.ok(!('scope' in org.recent[0]), '给页面的不带会话指纹');
  assert.equal(larynxOrgan(root, 'sister', { now: t }).ok, false, '姐姐那份是空的');
  const sum0 = recordUtterance(root, 'sister', { source: 'synth', sent: true, verified: null, limit: { perHour: 6, scope: 'all' } }, { now: t });
  assert.equal(sum0.verified, null, '姐姐不回读：verified 记「没查」');
  // 今天按北京日界算
  assert.equal(bjDayStart(Date.parse('2026-11-05T15:59:00Z')), Date.parse('2026-11-04T16:00:00Z'));
  assert.equal(bjDayStart(Date.parse('2026-11-05T16:01:00Z')), Date.parse('2026-11-05T16:00:00Z'));
  assert.ok(!cleanReason(`打开 C:\\Users\\x\\a.wav 失败 ${QQ} https://a.b/c`).match(/Users|\d{5,}|https/), '原因去掉路径、号码、链接');
  fs.rmSync(root, { recursive: true, force: true });
  ok('声带记账：现场合成 / 缓存 / 库里的、几秒（wav 头 / 桥接回的时长）、verified、被上限挡、服务冷启动、等了多久；今天几句、这一小时还剩几句（妹妹按会话、姐姐按人）');
}

// ④ 身体影子
{
  assert.deepEqual(eyesBody(null).blur, 0, '读不到身体核心就当不花');
  const sleepy = eyesBody({ now: { sleep: { asleep: false, S: 0.95, debtH: 4 }, systems: { musculo: { fatigue: 0.2 } } } });
  assert.ok(sleepy.blur > 0.5 && sleepy.why.includes('困了') && sleepy.why.includes('欠着觉'), `困了欠觉眼睛花（${sleepy.blur}）`);
  assert.ok(eyesBody({ now: { sleep: { S: 0.2, debtH: 0 } } }, { lookedLastHour: 60 }).strain >= 0.9, '一小时看 60 回眼睛酸');
  assert.equal(eyesBody({ now: { sleep: { asleep: true } } }).closed, true, '睡着闭眼');
  const fresh = eyesBody({ now: { sleep: { S: 0.2, debtH: -0.5 }, systems: {} } });
  assert.equal(fresh.blur, 0, '刚睡醒不花');
  const sick = larynxBody({ now: { systems: { immune: { inflammation: 0.8, phase: '病着' }, skin: {} } } });
  assert.ok(sick.hoarse > 0.5 && sick.why[0].includes('病着'), `生病嗓子哑（${sick.hoarse}）`);
  const chill = larynxBody({ now: { systems: { immune: { chill: 60, chillThreshold: 60 }, skin: { cold: 0.2 } } } });
  assert.ok(chill.hoarse > 0.3 && chill.why.includes('着凉了'), '着凉也哑一点');
  const talky = larynxBody({ now: { systems: {} } }, { secondsLastHour: 600, saidLastHour: 10 });
  assert.ok(talky.tired >= 0.9 && talky.hoarse < 0.4, '一小时说 10 分钟：累，但没病不算很哑');
  assert.equal(larynxBody(null).hoarse, 0);

  const root = tmp('organ-physio-');
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.mkdirSync(path.join(root, 'sister', 'state'), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', 'physio-fish.json'), JSON.stringify({ at: new Date(T0).toISOString(), now: { sleep: { S: 0.95, debtH: 5 }, systems: {} } }));
  fs.writeFileSync(path.join(root, 'sister', 'state', 'physio-sister.json'), JSON.stringify({ at: new Date(T0).toISOString(), now: { sleep: { S: 0.1 }, systems: { immune: { infection: 0.9, phase: '在扛' } } } }));
  recordLook(root, 'fish', { kind: 'image', clear: true }, { now: T0 });
  recordUtterance(root, 'sister', { source: 'synth', sent: true, seconds: 2 }, { now: T0 });
  const ef = eyesState(root, 'fish', { now: T0 + 1000 }), es = eyesState(root, 'sister', { now: T0 + 1000 });
  assert.ok(ef.body.blur > 0.5 && es.body.blur === 0, '妹妹困、姐姐不困：各读各的身体');
  assert.ok(larynxState(root, 'sister', { now: T0 + 1000 }).body.hoarse > 0.5, '姐姐在扛病，嗓子哑（读 sister/state/physio-sister.json）');
  assert.ok(larynxState(root, 'fish', { now: T0 + 1000 }).body.hoarse === 0);
  assert.equal(eyesOrgan(root, 'sister', { now: T0 }).ok, false, '姐姐还没看过东西');
  fs.rmSync(root, { recursive: true, force: true });
  ok('身体影子：困了 / 欠觉 / 看多了眼睛花，睡着闭眼；说多了嗓子累，生病 / 着凉嗓子哑；姐妹各读各的 physio（只算成器官状态）');
}

// ⑤ 神经图
{
  const { createRegistry, makeContext, createNet, stepNet, snapshotOf, eventInputs } = await import('../src/nerves.js');
  const { attachPhysio, PHYSIO_EDGES } = await import('../src/nerves-physio.js');
  const reg = attachPhysio(createRegistry());
  assert.ok(reg.nodes.larynx, '声带是节点');
  const into = PHYSIO_EDGES.filter((e) => e.to === 'larynx').map((e) => e.from);
  assert.ok(into.includes('motorCortex'), '运动皮层 → 声带');
  assert.ok(reg.edges.some((e) => e.from === 'broca' && e.to === 'motorCortex'), '布洛卡 → 运动皮层（原来就有）');
  for (const e of PHYSIO_EDGES.filter((x) => x.from === 'larynx' || x.to === 'larynx')) assert.ok(e.why.length >= 8, `${e.from}→${e.to} 写了依据`);
  const ctx = makeContext({ who: 'fish', registry: reg });
  assert.deepEqual(eventInputs({ type: 'saw', clear: true }, ctx, { at: T0 }).map((x) => [x.node, x.s]), [['retina', 0.6]]);
  assert.deepEqual(eventInputs({ type: 'saw', clear: false }, ctx, { at: T0 }).map((x) => [x.node, x.s]), [['retina', 0.2]]);
  assert.deepEqual(eventInputs({ type: 'read_text' }, ctx, { at: T0 }).map((x) => x.node), ['wernicke']);
  assert.deepEqual(eventInputs({ type: 'spoke', seconds: 3 }, ctx, { at: T0 }).map((x) => x.node), ['broca', 'motorCortex', 'larynx']);
  assert.deepEqual(eventInputs({ type: 'spoke' }, makeContext({ who: 'fish' }), { at: T0 }).map((x) => x.node), ['broca', 'motorCortex'], '没挂声带节点就只动皮层');
  const run = (inputs) => snapshotOf(stepNet(createNet(ctx, { now: T0 }), { now: T0 + 5000, inputs }, ctx), ctx).nodes;
  const base = run([]);
  const talk = run([{ kind: 'pulse', node: 'motorCortex', s: 0.9, at: T0 + 10 }]);
  assert.ok(talk.larynx.a > base.larynx.a + 1e-3, '运动皮层一动，声带跟着亮');
  const seen = run(eventInputs({ type: 'saw', clear: true }, ctx, { at: T0 + 10 }));
  const blurry = run(eventInputs({ type: 'saw', clear: false }, ctx, { at: T0 + 10 }));
  assert.ok(seen.retina.a > blurry.retina.a && seen.thalamus.a >= blurry.thalamus.a, '看清的比没看清的传得更实');

  const { createHormoneFeed } = await import('../src/hormone-feed.js');
  for (const who of ['fish', 'sister']) {
    const root = tmp('organ-feed-');
    const stateDir = who === 'sister' ? path.join(root, 'sister', 'state') : path.join(root, 'state');
    fs.mkdirSync(stateDir, { recursive: true });
    recordLook(root, who, { kind: 'image', clear: true }, { now: T0 - 1000 });
    recordUtterance(root, who, { sent: true, seconds: 4 }, { now: T0 - 1000 });
    let t = T0;
    const errs = [];
    const feed = createHormoneFeed({ who, stateDir, clock: () => t, onError: (e) => errs.push(e) });
    feed.tick();
    const a0 = feed.nerves.snapshot().nodes;
    assert.ok(a0.larynx.a < 0.1 && a0.retina.a < 0.1, `${who}：开头已有的旧记录不补`);
    recordLook(root, who, { kind: 'image', clear: true }, { now: t });
    recordRead(root, who, { read: true }, { now: t });
    recordUtterance(root, who, { sent: true, seconds: 4 }, { now: t });
    recordUtterance(root, who, { sent: false, blocked: 'hour' }, { now: t });
    t += 1000;
    feed.tick();
    const n1 = feed.nerves.snapshot().nodes;
    assert.ok(n1.retina.a > 0.2, `${who}：看了一张，视网膜亮了`);
    assert.ok(n1.larynx.a > 0.2, `${who}：发了一条语音，声带亮了`);
    assert.deepEqual(errs, []);
    fs.rmSync(root, { recursive: true, force: true });
  }
  ok('神经图：看清 / 看不清 / 认出字 → 视网膜 / 语言区；声带接在运动皮层后面（布洛卡 → 运动皮层 → 声带），发声点亮；每分钟取走新行，姐妹都通，旧的不补');
}

// ⑥ 汇总
{
  const { buildSummary, ORGANS_NOT_ON_PAGE_YET } = await import('../src/daughters-organs.js');
  const none = buildSummary({ who: 'fish' }).organs;
  for (const k of ['eyes', 'larynx']) {
    assert.deepEqual(Object.keys(none[k]).sort(), ['level', 'note', 'ok', 'tone']);
    assert.equal(none[k].tone, 'none'); assert.match(none[k].note, /还没有数据/);
  }
  assert.ok(!ORGANS_NOT_ON_PAGE_YET.includes('eyes') && !ORGANS_NOT_ON_PAGE_YET.includes('larynx'), '人体页已经画了这两个点');
  const eyes = { ok: true, today: { looks: 10, clearRate: 0.7, blurred: { download: 2, too_big: 1 }, read: { gotText: 3, matched: { book: 1, search: 2 } }, slow: 1 }, body: { blur: 0.4, why: ['困了'] } };
  const larynx = { ok: true, today: { said: 4, seconds: 12.4, blocked: { hour: 1 }, failed: 0, verified: { checked: 4, ok: 3 } }, limit: { remainingHour: 0, scope: 'session' }, body: { hoarse: 0.1, tired: 0 } };
  const o = buildSummary({ who: 'fish', eyes, larynx }).organs;
  assert.equal(o.eyes.tone, 'warn'); assert.equal(o.eyes.level, 0.4);
  assert.equal(o.eyes.note, '今天看了 10 回，看清 70%；没看清多半是下载失败；认出字 3 张（对上梗本 1、提醒去查 2）；1 回看得慢；眼睛有点花（困了）');
  assert.equal(o.larynx.tone, 'hot', '这一小时说满了');
  assert.equal(o.larynx.note, '今天说了 4 句、12 秒；这一小时还能说 0 句（按会话算，取最紧的）；被挡了 1 回；1 句没查到落地');
  assert.equal(buildSummary({ who: 'sister', eyes: { ...eyes, body: { closed: true } } }).organs.eyes.tone, 'sleep');
  assert.equal(buildSummary({ who: 'sister', larynx: { ...larynx, limit: { remainingHour: 5, scope: 'all' }, body: { hoarse: 0.7, why: ['着凉了'] } } }).organs.larynx.tone, 'hot');
  ok('汇总：eyes、larynx 两个点，状态 / 颜色 / 一句话 note 跟别的器官同一个格式；没数据灰掉写「还没有数据」');
}

// ⑦ 接线
{
  const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const iv = src('src/image-view.js');
  assert.ok(iv.includes("from './organs/eyes-organ.js'") && /noteLook\(\{\s*kind: anim/.test(iv) && iv.includes("noteLook({ kind: 'image', from: viewOptions.from === 'prefetch' ? 'prefetch' : 'chat', clear: false"), 'image-view：看完、没下下来都报');
  assert.ok(src('src/image-text.js').includes('noteRead(seen'), '认字报');
  assert.ok(src('src/eyes.js').includes("from: 'home'"), 'eyes_look 报');
  const br = src('src/bridge.js');
  assert.ok(br.includes("import { viewImage, createImageDownloader, DEFAULT_FFMPEG } from './image-view.js';"), '桥接原来的 import 没动');
  assert.ok(br.includes("seen(true, { how: 'sheet'") && br.includes("why: whyOf(img?.reason) || 'download'"), '桥接：视频、没下下来的图报');
  const qm = src('sister/qq-mcp.mjs');
  assert.ok(qm.includes("noteLook({ kind: 'video'") && qm.includes('throat.finish({ sent: true, verified: null })') && qm.includes("throat.finish({ blocked: 'hour' })"), '姐姐：视频、语音都报');
  const fm = src('src/mcp-snowluma-safe.js');
  assert.ok(fm.includes('beginUtterance({') && fm.includes("blocked: held ? 'hold' : ''") && fm.includes("how.how = 'cache'"), '妹妹：语音报，合成 / 缓存 / 备用分得清');
  assert.ok(src('src/daughters-console.js').includes('data.organs.larynx.read(who)'), '控制台汇总读两块');
  assert.ok(/\{key: 'eyes'[^\n]*view: 'eyes'/.test(src('public/body.html')) && /\{key: 'larynx'[^\n]*view: 'larynx'/.test(src('public/body.html')), '人体页有眼睛、声带的点（11-05 后补的卡）');
  ok('接线：看图、认字、eyes_look、桥接视频、姐姐视频和语音、妹妹语音都报到门面；原来的 import 没动；人体页有这两个点');
}

console.log(`\n${passed} 组全部通过`);
