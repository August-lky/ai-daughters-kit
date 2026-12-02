// 姐姐陪看（sister/cowatch.mjs）：认视频页、对上妹妹的记录、读她在抖音上做的事。不连浏览器。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { videoIdOf, pickWatchPage, impressionOf, douyinActions, createCowatch, judgeFrame, frameProbeJs, captureVideoFrame, whaleWatching } from '../sister/cowatch.mjs';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

// ① 视频号、挑页面
{
  assert.equal(videoIdOf('https://www.douyin.com/jingxuan?modal_id=7698432064617549119'), '7698432064617549119');
  assert.equal(videoIdOf('https://www.douyin.com/video/7690542590109715758?x=1'), '7690542590109715758');
  assert.equal(videoIdOf('https://www.douyin.com/?recommend=1'), '');
  const t = [
    { type: 'page', url: 'https://www.douyin.com/?recommend=1', webSocketDebuggerUrl: 'ws://a' },
    { type: 'iframe', url: 'https://www.douyin.com/video/111111111', webSocketDebuggerUrl: 'ws://b' },
    { type: 'page', url: 'https://www.douyin.com/jingxuan?modal_id=222222222', webSocketDebuggerUrl: 'ws://c' }
  ];
  assert.equal(pickWatchPage(t).webSocketDebuggerUrl, 'ws://c', '只挑带视频号的页面，不挑 iframe');
  assert.equal(pickWatchPage([{ type: 'page', url: 'https://www.douyin.com/', webSocketDebuggerUrl: 'ws://x' }]), null);
  ok('认出妹妹正在看的视频页');
}

// ② 妹妹的记录、她做的事
{
  const rows = [{ videoId: 'v1', title: '旧' }, { videoId: 'v1', title: '新', reflection: '好看' }, { videoId: 'v2' }];
  assert.equal(impressionOf('v1', rows).reflection, '好看', '同一条取最后一次');
  assert.equal(impressionOf('v9', rows), null);
  const inbox = [
    { at: 50, direction: 'outgoing', name: '旧的', text: '早就发了' },
    { at: 200, direction: 'incoming', name: '朋友', text: '朋友说的不算' },
    { at: 300, direction: 'outgoing', name: '群友462', text: '这只猫被拉成蛇了' },
    { at: 400, direction: 'outgoing', name: '老大', text: '', media: { type: 'shared-work', author: '冬冰' } }
  ];
  const share = { operations: [{ status: 'confirmed', completedAt: new Date(500).toISOString(), recipientName: '群友462' }, { status: 'failed', completedAt: new Date(600).toISOString() }] };
  assert.deepEqual(douyinActions(100, { inbox, share }), ['私信给 群友462：「这只猫被拉成蛇了」', '私信给 老大：一条视频（@冬冰）', '把一条视频转给了群友462']);
  ok('她在抖音上做的事：只读她发出去的，别人发给她的不读');
}

// ③ 节奏：换了视频才截图；攒够、隔够才叫姐姐；叫成功才算看过
{
  let url = 'https://www.douyin.com/jingxuan?modal_id=111111111';
  const fakeFetch = async () => ({ json: async () => [{ type: 'page', url, webSocketDebuggerUrl: 'ws://127.0.0.1:1/' }] });
  const fakeShot = async () => ({ jpeg: Buffer.from('jpegbytes'), why: 'ok', how: 'video' }); // 测试不连任何真窗口（端口 1 只是兜底）
  const cw = createCowatch({ everyMin: 0, fetchImpl: fakeFetch, captureImpl: fakeShot });
  await cw.tick();
  await cw.tick();
  assert.equal(cw._seen.length, 1, '同一条不重复记');
  url = 'https://www.douyin.com/jingxuan?modal_id=222222222';
  await cw.tick();
  assert.equal(cw._seen.length, 2);
  assert.equal(cw.watching(), true);
  const d = cw.due();
  assert.ok(d && d.text.includes('1.') && d.text.includes('2.'));
  assert.equal(cw.due() !== null, true, '没 commit 之前还算没看过');
  d.commit();
  assert.equal(cw.due(), null, 'commit 之后不再给');
  ok('换视频才记、叫成功才算看过');
}

// ④ 2026-10-30 截图一片黑：先问「视频有没有画面」，没有就等，不给黑图
{
  assert.equal(judgeFrame(null), 'none');
  assert.equal(judgeFrame({ found: false }), 'none');
  assert.equal(judgeFrame({ found: true, hasFrame: false, rs: 0 }), 'loading', '刚换条还没解出第一帧');
  assert.equal(judgeFrame({ found: true, hasFrame: true, lum: 1.2 }), 'black');
  assert.equal(judgeFrame({ found: true, hasFrame: true, lum: 80 }), 'ok');
  assert.equal(judgeFrame({ found: true, hasFrame: true, err: 'SecurityError' }), 'blocked');

  // 页面脚本能被解析（不真的跑），并且只读：没有点击、滚动、播放、暂停
  for (const js of [frameProbeJs(), frameProbeJs({ wantJpeg: true, maxW: 640, quality: 0.5 })]) {
    assert.doesNotThrow(() => new Function(`return ${js}`));
    assert.ok(!/\.click\(|scroll|\.play\(|\.pause\(|dispatchEvent|\.value\s*=/.test(js), '陪看的页面脚本必须是只读的');
  }

  ok('黑屏判断与只读页面脚本');
}

// ⑤ captureVideoFrame：用假的 CDP 连接，一路只会收到读取类请求
{
  const makeFake = (probes, { jpeg = Buffer.from('frame').toString('base64'), shot = null } = {}) => {
    const calls = [];
    let i = 0;

    return {
      calls,
      open: () => ({
        ready: Promise.resolve(),
        send: async (method, params) => {
          calls.push(method);

          if (method === 'Runtime.evaluate') {
            const wantJpeg = String(params.expression).includes("if (true)");
            const p = probes[Math.min(i, probes.length - 1)];

            if (!wantJpeg) i += 1;

            return { result: { value: JSON.stringify(wantJpeg ? { ...p, jpeg } : p) } };
          }

          if (method === 'Page.captureScreenshot') return { data: shot };

          throw new Error(`不该发这个请求：${method}`);
        },
        close() { calls.push('close'); }
      })
    };
  };

  const loading = { found: true, hasFrame: false, rs: 0, paused: true, t: 0 };
  const good = { found: true, hasFrame: true, lum: 60, paused: false, t: 3, rect: { x: 0, y: 0, w: 100, h: 60 } };
  // 先没画面、后来有了 → 取到图
  let f = makeFake([loading, loading, good]);
  let r = await captureVideoFrame('ws://x', { waitMs: 3000, stepMs: 5, openImpl: f.open });
  assert.equal(r.why, 'ok'); assert.equal(r.how, 'video'); assert.equal(r.jpeg.toString(), 'frame');
  assert.ok(f.calls.every((m) => ['Runtime.evaluate', 'close'].includes(m)), '只读取、不截屏、不点');
  // 一直没画面 → 不给图，说原因
  f = makeFake([loading]);
  r = await captureVideoFrame('ws://x', { waitMs: 30, stepMs: 5, openImpl: f.open });
  assert.equal(r.jpeg, null); assert.equal(r.why, 'loading');
  // 一直是黑的、而且是暂停着 → 当作没画面，不给黑图
  f = makeFake([{ ...good, lum: 0.5, paused: true, t: 0 }]);
  r = await captureVideoFrame('ws://x', { waitMs: 30, stepMs: 5, openImpl: f.open });
  assert.equal(r.jpeg, null); assert.equal(r.why, 'black');
  // 正在播、播过一阵子、画面就是黑的（真的黑场）→ 照给
  f = makeFake([{ ...good, lum: 0.5, paused: false, t: 9 }]);
  r = await captureVideoFrame('ws://x', { waitMs: 30, stepMs: 5, openImpl: f.open });
  assert.equal(r.why, 'dark'); assert.ok(r.jpeg);
  // 读不了视频像素（跨域污染）→ 退回屏幕截图（仍只截视频那一块）
  f = makeFake([{ ...good, err: 'SecurityError' }], { shot: Buffer.from('shotbytes').toString('base64') });
  r = await captureVideoFrame('ws://x', { waitMs: 30, stepMs: 5, openImpl: f.open });
  assert.equal(r.how, 'screenshot'); assert.equal(r.jpeg.toString(), 'shotbytes');
  // 页面上没有视频
  f = makeFake([{ found: false }]);
  r = await captureVideoFrame('ws://x', { waitMs: 30, stepMs: 5, openImpl: f.open });
  assert.equal(r.why, 'none'); assert.equal(r.jpeg, null);
  ok('取帧：等画面、不给黑图、真黑场照给、读不了像素才退回截屏');
}

// ⑥ 陪看节奏：刚换条没取到画面 → 文字里说一声，下一分钟再试，取到了才附图
{
  let url = 'https://www.douyin.com/video/333333333';
  const fakeFetch = async () => ({ json: async () => [{ type: 'page', url, webSocketDebuggerUrl: 'ws://127.0.0.1:1/' }] });
  const answers = [{ jpeg: null, why: 'loading' }, { jpeg: null, why: 'loading' }, { jpeg: Buffer.from('ok'), why: 'ok' }];
  let calls = 0;
  const cw = createCowatch({ everyMin: 0, fetchImpl: fakeFetch, captureImpl: async () => answers[Math.min(calls++, answers.length - 1)] });
  await cw.tick();
  assert.equal(cw._seen[0].shot, null);
  let d = cw.due();
  assert.ok(d.text.includes('没截到画面'), '没取到时要在文字里说清，不附黑图');
  assert.equal(d.images.length, 0);
  await cw.tick(); // 同一条，再试
  assert.equal(cw._seen.length, 1, '同一条不重复记');
  assert.equal(cw._seen[0].shot, null);
  await cw.tick(); // 第三回取到了
  assert.equal(cw._seen[0].shot.toString(), 'ok');
  d = cw.due();
  assert.equal(d.images.length, 1);
  assert.ok(d.text.includes('附了截图'));
  // 页面上根本没视频（none）就不反复试
  url = 'https://www.douyin.com/video/444444444';
  calls = 0;
  const cw2 = createCowatch({ everyMin: 0, fetchImpl: fakeFetch, captureImpl: async () => { calls++;

 return { jpeg: null, why: 'none' }; } });
  await cw2.tick(); await cw2.tick(); await cw2.tick();
  assert.equal(calls, 1, 'none 不重试');
  // 最多试 3 回
  calls = 0;
  const cw3 = createCowatch({ everyMin: 0, fetchImpl: fakeFetch, captureImpl: async () => { calls++;

 return { jpeg: null, why: 'loading' }; } });

  for (let n = 0; n < 6; n++) await cw3.tick();

  assert.equal(calls, 3, '最多试 3 回');
  ok('没取到画面不附黑图、同一条最多重试 3 回');
}

// ⑦ 2026-10-31 冤枉妹妹：她睡着 / 没在看时，页面自己的视频号变化不推、不算她在刷；她在自主观看时照推
{
  let url = 'https://www.douyin.com/jingxuan?modal_id=555555555';
  const fakeFetch = async () => ({ json: async () => [{ type: 'page', url, webSocketDebuggerUrl: 'ws://127.0.0.1:1/' }] });
  let shots = 0;
  const fakeShot = async () => { shots++;

 return { jpeg: Buffer.from('jpegbytes'), why: 'ok', how: 'video' }; }; // 不连任何真窗口

  let who = { watching: false, why: 'asleep' };
  const logs = [];
  const cw = createCowatch({ everyMin: 0, fetchImpl: fakeFetch, captureImpl: fakeShot, isWatching: () => who, log: (...a) => logs.push(a.join(' ')) });

  // 姐姐刚重启，页面上是上回留下的旧页面，她在睡 → 不截图、不记、不算在刷
  await cw.tick();
  assert.equal(shots, 0, '她没在看，不截图');
  assert.equal(cw._seen.length, 0, '她没在看，不记进 seen');
  assert.equal(cw.watching(), false);
  assert.equal(cw.due(), null);
  assert.ok(logs.some((l) => l.includes('没在看')), '说一声为什么没推');

  // 睡着时页面自己连播，换了好几条 → 照样不推
  for (const id of ['666666666', '777777777', '888888888']) { url = `https://www.douyin.com/jingxuan?modal_id=${id}`; await cw.tick(); }

  assert.equal(shots, 0);
  assert.equal(cw._seen.length, 0);
  assert.equal(cw.watching(), false, '连播换视频号不能当成她在刷');
  assert.equal(cw.due(), null);
  // 她醒了没开始刷：页面不动 → 还是不推
  who = { watching: false, why: 'idle' };
  await cw.tick();
  assert.equal(cw._seen.length, 0);
  // 她开始自主观看，页面还是原来那条（旧页面）→ 没换条，不算新的
  who = { watching: true, why: 'running' };
  await cw.tick();
  assert.equal(cw._seen.length, 0, '同一条旧页面不算她刚刷到');
  // 她真的翻到下一条 → 照推
  url = 'https://www.douyin.com/jingxuan?modal_id=999999999';
  await cw.tick();
  assert.equal(cw._seen.length, 1);
  assert.equal(shots, 1);
  assert.equal(cw.watching(), true);
  const d = cw.due();
  assert.ok(d && d.images.length === 1, '在自主观看时照推');
  // 推之前她睡了：不推；睡久了攒着的作废
  who = { watching: false, why: 'asleep' };
  assert.equal(cw.watching(), false);
  assert.equal(cw.due(), null, '睡着了不叫姐姐');
  who = { watching: true, why: 'running' };
  assert.ok(cw.due(), '醒来继续看，没过期的还在');
  cw._seen[0].at = Date.now() - 31 * 60e3;
  assert.equal(cw.due(), null, '攒了 31 分钟没给姐姐看的作废');
  ok('她睡着 / 没在看：页面视频号变化不推、不算在刷；在自主观看照推；攒久了作废');
}

// ⑧ 判断本身出错：当她没在看（宁可漏推，不冤枉）
{
  const fakeFetch = async () => ({ json: async () => [{ type: 'page', url: 'https://www.douyin.com/video/123456789', webSocketDebuggerUrl: 'ws://127.0.0.1:1/' }] });
  let shots = 0;
  const cw = createCowatch({ everyMin: 0, fetchImpl: fakeFetch, captureImpl: async () => { shots++;

 return { jpeg: Buffer.from('x'), why: 'ok' }; }, isWatching: () => { throw new Error('读不了'); } });
  await cw.tick();
  assert.equal(shots, 0);
  assert.equal(cw._seen.length, 0);
  assert.equal(cw.watching(), false);
  // 不传 isWatching 保持老行为（测试和别处的用法）
  const cw2 = createCowatch({ everyMin: 0, fetchImpl: fakeFetch, captureImpl: async () => ({ jpeg: Buffer.from('x'), why: 'ok' }) });
  await cw2.tick();
  assert.equal(cw2._seen.length, 1);
  ok('判断出错当没在看；默认行为不变');
}

// ⑨ whaleWatching：睡眠、插件自主观看锁、最近的观看记录（全用临时目录，不碰真状态）
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cowatch-'));
  const plug = path.join(tmp, 'plugin'), bridge = path.join(tmp, 'bridge');
  fs.mkdirSync(plug); fs.mkdirSync(bridge);
  const NOW = 1_800_000_000_000;
  const base = { stateDir: plug, bridgeStateDir: bridge, now: () => NOW, aliveImpl: () => true };
  const write = (dir, name, v) => fs.writeFileSync(path.join(dir, name), typeof v === 'string' ? v : JSON.stringify(v));
  const rm = (dir, name) => fs.rmSync(path.join(dir, name), { force: true });

  assert.deepEqual(whaleWatching(base), { watching: false, why: 'idle' }, '什么都没有 = 没在看');
  // 自主观看锁
  write(plug, 'watch-loop.lock', { version: 1, runId: 'r', pid: 4242, heartbeatAt: NOW - 2000 });
  assert.deepEqual(whaleWatching(base), { watching: true, why: 'running' });
  assert.equal(whaleWatching({ ...base, aliveImpl: () => false }).watching, false, '锁的进程已经不在 = 残留锁，不算');
  write(plug, 'watch-loop.lock', { version: 1, runId: 'r', pid: 4242, heartbeatAt: NOW - 5 * 60e3 });
  assert.equal(whaleWatching(base).watching, false, '心跳停了 5 分钟 = 不算');
  // 睡着：锁再新鲜也不算
  write(plug, 'watch-loop.lock', { version: 1, runId: 'r', pid: 4242, heartbeatAt: NOW - 1000 });
  write(bridge, 'sleep-state.json', { sleeping: true, since: NOW - 1e6, until: NOW + 1e6 });
  assert.deepEqual(whaleWatching(base), { watching: false, why: 'asleep' });
  write(bridge, 'sleep-state.json', { sleeping: true, since: NOW - 1e6, until: NOW - 1 });
  assert.equal(whaleWatching(base).watching, true, '睡到点已过 = 醒着');
  write(bridge, 'sleep-state.json', { sleeping: false });
  assert.equal(whaleWatching(base).watching, true);
  rm(plug, 'watch-loop.lock');
  // 最近的观看记录
  const row = (at, extra = '') => JSON.stringify({ at, videoId: 'v', title: 't', reflection: extra });
  write(plug, 'video-impressions.jsonl', `${row(NOW - 3600e3)}\n${row(NOW - 2 * 60e3, 'x'.repeat(3000))}\n`);
  assert.deepEqual(whaleWatching(base), { watching: true, why: 'recent' }, '2 分钟前有记录 = 还在看');
  write(plug, 'video-impressions.jsonl', `${row(NOW - 2 * 60e3)}\n${row(NOW - 20 * 60e3)}\n{"at":`);
  assert.equal(whaleWatching(base).watching, false, '最后一条有效记录是 20 分钟前（末尾半行不当真）');
  write(bridge, 'sleep-state.json', { sleeping: true, until: NOW + 1e6 });
  write(plug, 'video-impressions.jsonl', `${row(NOW - 1000)}\n`);
  assert.equal(whaleWatching(base).watching, false, '睡着时刚有记录也不算');
  fs.rmSync(tmp, { recursive: true, force: true });
  ok('whaleWatching：睡着 / 锁在跑 / 最近有记录 / 残留锁 / 半行日志');
}

console.log(`全部通过：${passed} 组`);
