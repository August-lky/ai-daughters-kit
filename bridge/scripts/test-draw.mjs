// 画画工具 draw_picture（2026-10-30；src/draw-picture.js + 两边 MCP 的接线）。
// 分两部分：
//   ① 纯函数和假进程：尺寸、拼页面、错误话术、存进脑子（临时目录）、限额、超时 / 没画出来 / 残留清理——全用假的 spawn / kill / sweep，
//      不会碰任何真进程。
//   ② 真 Edge 无头渲染一张 SVG 和一张带脚本报错的 canvas：用独立的临时 user-data-dir，不开调试端口；
//      跑前跑后核对抖音专用 Edge（9227 那个）的主进程号没变，并确认没有带本趟目录名的 Edge 残留。
//      找不到 Edge 就跳过这一段并说明。
//   ③ 2026-11-06：三支笔（public/vendor/draw/）内联、真 Edge 里能用；上色（Seedream 全用假的 fetch，不联网、不花钱）、限额、出错、file 再发。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  DRAW_LIMITS, DRAW_TOOL, DrawError, findEdge, sizeFromSvg, resolveSize, safeBackground, checkSource, buildDocument,
  pngSize, consoleErrorsFrom, sweepLeftovers, renderPicture, bjNow, safeTitle, nextPicturePath, savePicture,
  createDrawLimiter, makePicture, pictureReport, previewHint, vendorScripts, DRAW_PENS
} from '../src/draw-picture.js';
import { paintPicture, buildPaintPrompt, paintUsedToday, paintSize, PAINT_DEFAULTS, isMonoStyle, toJpeg } from '../src/draw-paint.js';
import { createCanvas, loadImage } from '@napi-rs/canvas';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'draw-test-')); tmpDirs.push(d); return d; };

/** 造一个只有文件头的 PNG（宽、高对就行）。 */
function fakePng(w, h, pad = 100) {
  const b = Buffer.alloc(33 + pad);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}

// ① Edge 在哪、画布多大
{
  const here = (set) => (p) => set.has(p);
  assert.equal(findEdge({ env: { 'ProgramFiles(x86)': 'C:\\PF86', ProgramFiles: 'C:\\PF' }, exists: here(new Set(['C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe'])) }), 'C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe');
  assert.equal(findEdge({ env: {}, exists: here(new Set(['D:\\mine\\msedge.exe'])), configured: 'D:\\mine\\msedge.exe' }), 'D:\\mine\\msedge.exe', '配了路径先用配的');
  assert.equal(findEdge({ env: {}, exists: () => false }), '');
  assert.deepEqual(sizeFromSvg('<svg viewBox="0 0 800 600" xmlns="x"/>'), { width: 800, height: 600 });
  assert.deepEqual(sizeFromSvg('<svg width="400px" height="300" xmlns="x"/>'), { width: 400, height: 300 });
  assert.equal(sizeFromSvg('<svg xmlns="x"/>'), null);
  assert.deepEqual(resolveSize({}), { width: 1024, height: 768 }, '什么都没给：1024×768');
  assert.deepEqual(resolveSize({ svg: '<svg viewBox="0 0 800 400"/>' }), { width: 800, height: 400 }, 'SVG 自带比例按它来');
  assert.deepEqual(resolveSize({ width: 500, height: 300 }), { width: 500, height: 300 });
  assert.deepEqual(resolveSize({ width: 10, height: 99999 }), { width: 64, height: 2400 }, '夹在 64～2400');
  const big = resolveSize({ width: 2400, height: 2400 });
  assert.ok(big.width * big.height <= DRAW_LIMITS.maxPixels, '总像素也有上限');
  assert.equal(safeBackground('#101030'), '#101030');
  assert.equal(safeBackground('black'), 'black');
  assert.equal(safeBackground('red;}</style><script>x'), '#ffffff', '背景色只收安全写法');
  assert.equal(safeBackground(''), '#ffffff');
  ok('找 Edge、定画布大小、背景色');
}

// ② 源码检查：话是给她看的家常话
{
  const msgs = [];
  for (const args of [{}, { svg: 'x', html: 'y' }, { svg: 'hello' }, { svg: `<svg>${'a'.repeat(DRAW_LIMITS.maxSourceBytes)}</svg>` }]) {
    try { checkSource(args); assert.fail('应该报错'); } catch (e) { assert.ok(e instanceof DrawError); msgs.push(e.message); }
  }
  assert.equal(new Set(msgs).size, 4);
  for (const m of msgs) {
    assert.ok(!/token|花费|妈妈|上一个我|Error|undefined/.test(m), `话术里不该有这些：${m}`);
    assert.ok(/可以|填|把|试/.test(m), '要告诉她下一步怎么办');
  }
  assert.deepEqual(checkSource({ svg: '  <svg viewBox="0 0 1 1"/>  ' }), { kind: 'svg', source: '<svg viewBox="0 0 1 1"/>' });
  assert.equal(checkSource({ html: '<canvas></canvas>' }).kind, 'html');
  ok('源码检查：缺、双填、没有 <svg>、太长，都给得出人话');
}

// ③ 拼出来的页面：不联网、尺寸固定、不掉进怪异模式
{
  const doc = buildDocument({ kind: 'svg', source: '<?xml version="1.0"?><svg viewBox="0 0 10 10"></svg>', width: 640, height: 480, background: 'black' });
  assert.ok(doc.startsWith('<!doctype html>'));
  assert.match(doc, /Content-Security-Policy[^>]*default-src 'none'/);
  assert.ok(!/<\?xml/.test(doc), '去掉 xml 声明');
  assert.match(doc, /body>svg\{display:block;width:640px;height:480px\}/);
  assert.match(doc, /background:black/);
  const h = buildDocument({ kind: 'html', source: '<!DOCTYPE html><html><body><canvas id=c></canvas></body></html>', width: 300, height: 200 });
  assert.equal((h.match(/<!doctype/gi) || []).length, 1, '她自己写的 doctype 去掉，只留我们放在最前面的那一个');
  assert.ok(h.includes('<canvas id=c>'));
  ok('拼页面：内容安全策略不联网、SVG 铺满画布、doctype 只留一个');
}

// ④ 零碎：PNG 头、脚本报错、标题、文件名、时间
{
  assert.deepEqual(pngSize(fakePng(321, 123)), { width: 321, height: 123 });
  assert.equal(pngSize(Buffer.from('not a png at all, definitely not')), null);
  const log = [
    '[1:2:3:INFO:CONSOLE:2] "hello", source: file:///x (2)',
    '[1:2:3:INFO:CONSOLE:4] "Uncaught ReferenceError: nope is not defined", source: file:///x (4)',
    '[1:2:3:INFO:CONSOLE:5] "Uncaught ReferenceError: nope is not defined", source: file:///x (5)',
    '[1:2:3:INFO:CONSOLE:9] "Uncaught TypeError: x.y is not a function", source: file:///x (9)'
  ].join('\n');
  assert.deepEqual(consoleErrorsFrom(log), ['Uncaught ReferenceError: nope is not defined', 'Uncaught TypeError: x.y is not a function'], '只挑报错、去重');
  assert.equal(safeTitle('黄昏 / 楼顶:*?'), '黄昏 楼顶');
  assert.equal(safeTitle('', '雨夜里的一盏灯，路过的人都停了一下，然后又走了'), '雨夜里的一盏灯，路过的人都停了一下，然后又走了'.slice(0, 24));
  assert.equal(safeTitle(''), '无题');
  assert.equal(safeTitle('...'), '无题');
  // 校正过时钟：主机快 3 小时、时区 UTC-8——北京时间应是 主机UTC +8 −3
  assert.deepEqual(bjNow(3 * 3600e3, Date.UTC(2026, 9, 30, 9, 5)), { day: '2026-10-30', hm: '14:05' });
  assert.deepEqual(bjNow(0, Date.UTC(2026, 9, 30, 17, 30)), { day: '2026-10-31', hm: '01:30' }, '跨零点要进到第二天');
  const dir = tmp();
  fs.writeFileSync(path.join(dir, '2026-10-30-黄昏.png'), 'x');
  assert.equal(path.basename(nextPicturePath(dir, '2026-10-30', '黄昏')), '2026-10-30-黄昏-2.png', '重名加 -2，不盖掉');
  ok('PNG 头、脚本报错、标题、重名、北京时间');
}

// ⑤ 存进脑子（临时目录）：作品/画/<日期>-<标题>.png + 画册.md 一行
{
  const brain = tmp();
  const works = path.join(brain, '作品');
  fs.mkdirSync(works, { recursive: true });
  const png = fakePng(800, 600, 2000);
  const a = savePicture({ worksDir: works, brainDir: brain, png, title: '黄昏', caption: '紫转橘，太阳卡在楼顶上', width: 800, height: 600, nowMs: Date.UTC(2026, 9, 30, 9, 5), skewMs: 3 * 3600e3 });
  assert.equal(a.rel, '作品/画/2026-10-30-黄昏.png');
  assert.deepEqual(fs.readFileSync(a.file), png);
  const b = savePicture({ worksDir: works, brainDir: brain, png, title: '黄昏', width: 800, height: 600, nowMs: Date.UTC(2026, 9, 30, 9, 6), skewMs: 3 * 3600e3 });
  assert.equal(b.rel, '作品/画/2026-10-30-黄昏-2.png');
  const album = fs.readFileSync(path.join(works, '画', '画册.md'), 'utf8');
  assert.match(album, /^# 我画的画/);
  assert.match(album, /- 2026-10-30 14:05 《黄昏》 2026-10-30-黄昏\.png（800×600） —— 紫转橘，太阳卡在楼顶上/);
  assert.equal(album.split('\n').filter((l) => l.startsWith('- ')).length, 2, '每张一行');
  ok('存进脑子：作品/画/日期-标题.png，画册里一张一行，重名不盖');
}

// ⑥ 假 Edge：成功、超时、没画出来、启动失败、没有 Edge、脚本报错——都不碰真进程
{
  const calls = { spawn: [], kill: [], sweep: [] };
  const edgeDir = tmp();
  const fakeEdge = path.join(edgeDir, 'msedge.exe');
  fs.writeFileSync(fakeEdge, '');
  const makeChild = ({ writePng = null, exitCode = 0, stderr = '', hang = false, pid = 424242 }) => (exe, args) => {
    calls.spawn.push({ exe, args });
    const c = new EventEmitter();
    c.stderr = new EventEmitter();
    c.pid = pid;
    c.exitCode = null;
    const out = args.find((a) => a.startsWith('--screenshot='))?.slice('--screenshot='.length);
    if (!hang) {
      setTimeout(() => {
        if (writePng && out) fs.writeFileSync(out, writePng);
        if (stderr) c.stderr.emit('data', Buffer.from(stderr));
        c.exitCode = exitCode;
        c.emit('close', exitCode);
      }, 20);
    }
    return c;
  };
  const common = (child) => ({
    edgePath: fakeEdge, tmpRoot: tmp(), spawnImpl: child,
    killImpl: async (pid) => { calls.kill.push(pid); }, sweepImpl: async (m) => { calls.sweep.push(m); }
  });
  const svg = '<svg viewBox="0 0 640 480" xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>';

  // 成功：不用清残留；参数里没有调试端口，用户目录是我们自己的临时目录
  let r = await renderPicture({ svg, ...common(makeChild({ writePng: fakePng(640, 480) })) });
  assert.deepEqual([r.width, r.height], [640, 480]);
  assert.equal(calls.sweep.length, 0, '正常退出不用清残留');
  assert.equal(calls.kill.length, 0, '已经退出的不再去结束');
  const args = calls.spawn[0].args;
  assert.ok(args.includes('--headless'));
  assert.ok(!args.some((a) => /remote-debugging|9227/.test(a)), '绝不开调试端口、绝不碰 9227');
  const ud = args.find((a) => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
  assert.match(ud, /qqbridge-draw-[0-9a-f]{16}/, '独立的随机临时目录');
  assert.ok(args.includes('--window-size=640,480'));
  assert.ok(!fs.existsSync(path.dirname(ud)), '画完临时目录删干净');

  // 脚本报错：画面照给，报错带回来
  r = await renderPicture({ html: '<canvas/>', ...common(makeChild({ writePng: fakePng(1024, 768), stderr: '[1:2:3:INFO:CONSOLE:4] "Uncaught ReferenceError: nope is not defined", source: file:///x (4)\n' })) });
  assert.deepEqual(r.scriptErrors, ['Uncaught ReferenceError: nope is not defined']);
  assert.match(pictureReport({ png: fakePng(1, 1), width: 1024, height: 768, saved: { rel: '作品/画/a.png' }, scriptErrors: r.scriptErrors }, { sent: '群 1' }), /页面脚本报了错/);

  // 超时：结束自己那一趟进程 + 清带本趟目录名的残留，话是人话
  calls.kill.length = 0; calls.sweep.length = 0;
  await assert.rejects(renderPicture({ svg, timeoutMs: 150, ...common(makeChild({ hang: true, pid: 777001 })) }), (e) => {
    assert.ok(e instanceof DrawError); assert.equal(e.reason, 'timeout');
    assert.match(e.message, /停不下来的循环|太复杂/); assert.ok(!/Error|undefined/.test(e.message));
    return true;
  });
  assert.deepEqual(calls.kill, [777001]);
  assert.equal(calls.sweep.length, 1);
  assert.match(calls.sweep[0], /^qqbridge-draw-[0-9a-f]{16}$/);

  // 退出了却没有图
  calls.sweep.length = 0;
  await assert.rejects(renderPicture({ svg, ...common(makeChild({ exitCode: 1, stderr: '[1:2:3:INFO:CONSOLE:1] "Uncaught SyntaxError: bad", source: x (1)\n' })) }), (e) => { assert.equal(e.reason, 'no-output'); assert.match(e.message, /Uncaught SyntaxError: bad/); return true; });
  assert.equal(calls.sweep.length, 1, '没画出来要清一遍残留');

  // 启动失败
  await assert.rejects(renderPicture({ svg, ...common(() => { throw new Error('EPERM'); }) }), (e) => { assert.equal(e.reason, 'spawn-failed'); assert.ok(!/EPERM/.test(e.message)); return true; });
  // 没有 Edge
  await assert.rejects(renderPicture({ svg, edgePath: '', env: {}, exists: () => false, tmpRoot: tmp(), spawnImpl: () => { throw new Error('不该启动'); } }), (e) => { assert.equal(e.reason, 'no-edge'); return true; });
  // 源码不对，连 Edge 都不用找
  await assert.rejects(renderPicture({ svg: 'x', ...common(() => { throw new Error('不该启动'); }) }), (e) => e.reason === 'no-svg-tag');
  ok('假 Edge：成功、脚本报错、超时被结束、没出图、启动失败、没有 Edge，参数里没有调试端口');
}

// ⑦ 清残留只认自己生成的目录名
{
  let called = 0;
  const fakeExec = () => { called += 1; };
  assert.equal(await sweepLeftovers('', { execFileImpl: fakeExec }), false);
  assert.equal(await sweepLeftovers('9227', { execFileImpl: fakeExec }), false);
  assert.equal(await sweepLeftovers('qqbridge-draw-', { execFileImpl: fakeExec }), false, '目录名不完整不动手');
  assert.equal(await sweepLeftovers("x'; Stop-Process -Name msedge", { execFileImpl: fakeExec }), false);
  assert.equal(called, 0, '不合规的名字连 PowerShell 都不调');
  let script = '';
  await sweepLeftovers('qqbridge-draw-0123456789abcdef', { execFileImpl: (f, a, o, cb) => { script = a[a.length - 1]; cb(); } });
  assert.match(script, /Contains\('qqbridge-draw-0123456789abcdef'\)/);
  ok('清残留：只认 qqbridge-draw-十六进制 的目录名，别的 Edge 一概不碰');
}

// ⑧ makePicture 全流程（假渲染）：存、发的那份、太大缩小、限额、send:false
{
  const brain = tmp();
  const works = path.join(brain, '作品');
  const png = fakePng(800, 600, 1000);
  const render = async () => ({ png, width: 800, height: 600, ms: 5, scriptErrors: [] });
  const res = await makePicture({ svg: '<svg/>', title: '黄昏', caption: '一句说明' }, { worksDir: works, brainDir: brain, render, skewMs: 0 });
  assert.equal(res.saved.rel, '作品/画/' + bjNow(0).day + '-黄昏.png');
  assert.equal(res.sendMime, 'image/png');
  assert.match(pictureReport(res, { sent: '群 1' }), /画好了（800×600.*已发到群 1.*存进脑子了：作品\/画\//);
  // 太大：缩小发，脑子里存原图
  const bigPng = fakePng(2000, 2000, 900 * 1024);
  const shrink = async () => ({ buffer: Buffer.alloc(300 * 1024, 1), mimeType: 'image/jpeg' });
  const big = await makePicture({ svg: '<svg/>', title: '大图' }, { worksDir: works, brainDir: brain, render: async () => ({ png: bigPng, width: 2000, height: 2000, ms: 1 }), shrink });
  assert.equal(big.sendMime, 'image/jpeg'); assert.equal(big.shrunk, true); assert.equal(fs.statSync(big.saved.file).size, bigPng.length);
  // 缩不动：要发就说清楚，只存不发就没关系
  await assert.rejects(makePicture({ svg: '<svg/>', title: '更大' }, { worksDir: works, brainDir: brain, render: async () => ({ png: bigPng, width: 2000, height: 2000, ms: 1 }), shrink: async () => null }), (e) => e.reason === 'too-big' && /改小|太大/.test(e.message));
  const keep = await makePicture({ svg: '<svg/>', title: '只存', send: false }, { worksDir: works, brainDir: brain, render: async () => ({ png: bigPng, width: 2000, height: 2000, ms: 1 }), shrink: async () => null });
  assert.ok(keep.saved);
  // 存不进脑子：图照给，说一声
  const noSave = await makePicture({ svg: '<svg/>' }, { worksDir: works, brainDir: brain, render, save: () => { throw new Error('disk full'); } });
  assert.equal(noSave.saved, null); assert.match(pictureReport(noSave), /没能存进脑子/);
  // 限额：一小时 N 张，第 N+1 张说多久后再来；源码不对不占额度
  let t = 1_000_000;
  const limiter = createDrawLimiter({ perHour: 2, now: () => t });
  await makePicture({ svg: '<svg/>' }, { worksDir: works, render, limiter });
  await assert.rejects(makePicture({ svg: 'x' }, { worksDir: works, render, limiter }), (e) => e.reason === 'no-svg-tag');
  await makePicture({ svg: '<svg/>' }, { worksDir: works, render, limiter });
  await assert.rejects(makePicture({ svg: '<svg/>' }, { worksDir: works, render, limiter }), (e) => e.reason === 'limit' && /歇一会儿/.test(e.message) && !/token|花费/.test(e.message));
  t += 3600e3 + 1;
  await makePicture({ svg: '<svg/>' }, { worksDir: works, render, limiter });
  ok('全流程：存一份、太大缩小发、缩不动要说、限额、存不进脑子也给图');
}

// ⑨ 两边 MCP 的接线：同名同参数，用的是同一份说明
{
  const whale = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
  const sister = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
  for (const [who, src] of [['小鲸鱼', whale], ['姐姐', sister]]) {
    assert.match(src, /from '(\.\.\/src|\.)\/draw-picture\.js'/, `${who} 引入了 draw-picture.js`);
    assert.match(src, /server\.tool\(\s*DRAW_TOOL\.name/, `${who} 用 DRAW_TOOL.name 注册`);
    for (const p of Object.keys(DRAW_TOOL.parameters)) assert.ok(src.includes(`DRAW_TOOL.parameters.${p}`), `${who} 带上了参数 ${p}`);
  }
  assert.equal(DRAW_TOOL.name, 'draw_picture');
  assert.ok(!/token|花费|妈妈/.test(DRAW_TOOL.description + JSON.stringify(DRAW_TOOL.parameters)), '给她们看的说明不提花费');
  assert.match(DRAW_TOOL.description, /可以/);
  ok('接线：两边同名 draw_picture，参数说明同一份');
}

// ⑪ 三支笔（2026-11-06）：文件在、MIT、版本对，内联进页面、挂成全局，页面照旧不联网
{
  const dir = new URL('../public/vendor/draw/', import.meta.url);
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(new URL(f, dir))).digest('hex');
  const readme = fs.readFileSync(new URL('README.md', dir), 'utf8');
  for (const pen of DRAW_PENS) {
    assert.ok(readme.includes(sha(pen.file)), `${pen.file} 跟 README 里记的 sha256 一样（原样拷来，没改过）`);
    const lic = fs.readFileSync(new URL(pen.file.replace(/(\.cjs)?\.js$/, '.LICENSE'), dir), 'utf8');
    assert.match(lic, /^MIT License/, `${pen.file} 留着 MIT 许可证`);
  }
  assert.match(readme, /roughjs@4\.6\.6/); assert.match(readme, /perfect-freehand@1\.2\.2/); assert.match(readme, /simplex-noise@4\.0\.3/);
  const pens = vendorScripts();
  assert.ok(pens.startsWith('<script>') && pens.endsWith('</script>'));
  assert.equal((pens.match(/<\/script/g) || []).length, 1, '笔的代码里不会提前把 <script> 关掉');
  assert.ok(pens.includes('var rough='), 'rough 是全局');
  for (const g of ['getStroke', 'getStrokePoints', 'getStrokeOutlinePoints', 'createNoise2D', 'createNoise3D', 'createNoise4D']) assert.ok(pens.includes(`window.${g}=module.exports.${g};`), `${g} 挂到 window 上`);
  assert.ok(!/sourceMappingURL/.test(pens), '不带 source map 那行（不去找 .map 文件）');
  const doc = buildDocument({ kind: 'html', source: '<canvas id=c></canvas><script>rough.canvas(c)</script>', width: 300, height: 200 });
  assert.ok(doc.indexOf('var rough=') < doc.indexOf('<canvas id=c>'), '笔先放进页面，她的脚本后跑');
  assert.match(doc, /Content-Security-Policy[^>]*default-src 'none'/, '照旧不联网');
  assert.equal(vendorScripts({ dir: tmp() }), '', '文件缺了就不放，画照样能画');
  assert.ok(buildDocument({ kind: 'svg', source: '<svg/>', width: 10, height: 10, pens: '' }).length < 400, '测试里可以不带笔');
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(!Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((d) => /rough|perfect-freehand|simplex-noise/.test(d)), '没往项目依赖里加东西');
  ok('三支笔：原样拷来、留着 MIT、内联在她的代码前面、挂成全局（rough / getStroke / createNoise2D），没加项目依赖');
}

// ⑫ 上色（2026-11-06，Seedream 全用假的，不联网、不花钱）：草稿当参考图、提示词、两张都存、发哪张、每人每天 4 张、出错照样有草稿
{
  const root = tmp();
  fs.mkdirSync(path.join(root, 'state'));
  const KEY = 'fake-paint-key-0987654321';
  const keyFile = path.join(root, 'state', 'image-api-key.txt');
  const brain = tmp();
  const works = path.join(brain, '作品');
  const draftPng = fakePng(800, 600, 1000);
  const render = async () => ({ png: draftPng, width: 800, height: 600, ms: 5, scriptErrors: [] });
  const jpeg = (w, h) => { const b = Buffer.alloc(400); Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]).copy(b, 0); b.writeUInt16BE(h, 7); b.writeUInt16BE(w, 9); return b; };
  let calls = [];
  const fakeApi = (status = 200, body = { data: [{ b64_json: jpeg(1408, 1056).toString('base64') }] }) => async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    return { ok: status === 200, status, text: async () => JSON.stringify(body) };
  };
  const real = Date.UTC(2026, 10, 6, 2, 0); // 北京 11-06 10:00
  const ctx = (who, fetchImpl, extra = {}) => ({
    worksDir: works, brainDir: brain, render, skewMs: 0, nowMs: real, root, who, paintCfg: {},
    paint: (o) => paintPicture({ ...o, fetchImpl }), ...extra
  });

  // 没钥匙：草稿照样画好存好，不发（她要的是成品），告诉她怎么发草稿
  const noKey = await makePicture({ svg: '<svg/>', title: '黄昏', paint: { style: '水彩' } }, ctx('fish', fakeApi()));
  assert.equal(calls.length, 0, '没钥匙不去调接口');
  assert.equal(noKey.paint.painted, null); assert.match(noKey.paint.error, /还没接好/);
  assert.equal(noKey.hold, true, '上色没成，草稿先不替她发出去');
  assert.ok(fs.existsSync(noKey.saved.file) && /-草稿\.png$/.test(noKey.saved.file), '草稿存好了');
  assert.match(pictureReport(noKey), /上色没成：.*还没接好.*草稿照样存好了，也能发/);
  assert.match(previewHint(noKey), new RegExp(`file 填它的文件名（草稿是「${path.basename(noKey.saved.file)}」）`));
  fs.writeFileSync(keyFile, `# 说明\n${KEY}\n`);

  const res = await makePicture({ svg: '<svg/>', title: '黄昏', caption: '紫转橘', paint: { style: '水彩', note: '妹妹坐在窗边，姐姐在身后，我想要暖一点的光' } }, ctx('fish', fakeApi()));
  assert.equal(calls.length, 1);
  const req = calls[0];
  assert.equal(req.auth, `Bearer ${KEY}`);
  assert.equal(req.body.model, 'doubao-seedream-5-5-261028', '11-19 起上色用 5.5（拍照还是 5.0）');
  assert.equal(req.body.image.length, 1, '只喂草稿这一张参考图');
  assert.equal(req.body.image[0], `data:image/png;base64,${draftPng.toString('base64')}`, '参考图就是她的草稿');
  assert.equal(req.body.size, paintSize(800, 600), '跟草稿一样的比例');
  assert.equal(req.body.watermark, false); assert.equal(req.body.response_format, 'b64_json');
  assert.ok(!('optimize_prompt_options' in req.body), '提示词优化默认关着');
  const p = req.body.prompt;
  assert.match(p, /构图跟草稿一模一样/); assert.match(p, /配色就是这幅画的配色/); assert.match(p, /只把笔触、光影和质感画出来/);
  assert.match(p, /不加草稿里没有的人、动物和东西/); assert.match(p, /透明水彩/);
  assert.match(p, /暖一点的光/);
  assert.doesNotMatch(p, /妹妹|姐姐/, '给模型的话里不叫妹妹 / 姐姐，跟拍照一样');
  assert.match(p, /蓝发女孩坐在窗边，橘发女孩在身后/); assert.match(p, /画里的「我」是蓝发女孩/);
  assert.match(p, /蓝发女孩是蓝色渐变长卷发/); assert.match(p, /橘发女孩是橘色长卷发/);
  assert.ok(!p.includes(KEY));
  // 两张都存，同一个编号；画册标明草稿 / 成品
  assert.match(res.saved.rel, /^作品\/画\/2026-11-06-黄昏-2-草稿\.png$/, '跟上一张没上成色的草稿错开编号');
  assert.equal(path.basename(res.paint.painted.saved.file), '2026-11-06-黄昏-2-成品.jpg');
  assert.deepEqual([res.paint.painted.width, res.paint.painted.height], [1408, 1056]);
  const album = fs.readFileSync(path.join(works, '画', '画册.md'), 'utf8');
  assert.match(album, /《黄昏》 【草稿】 2026-11-06-黄昏-2-草稿\.png（800×600） —— 紫转橘/);
  assert.match(album, /《黄昏》 【成品·水彩】 2026-11-06-黄昏-2-成品\.jpg（1408×1056） —— 紫转橘/);
  // 默认发成品；send:false 两张都给她看
  assert.equal(res.paint.pick, 'painted'); assert.equal(res.sendMime, 'image/jpeg'); assert.ok(res.sendBuffer.equals(jpeg(1408, 1056)));
  assert.equal(res.hold, false); assert.equal(res.sentSaved.rel, '作品/画/2026-11-06-黄昏-2-成品.jpg');
  assert.deepEqual(res.views.map((v) => v.label), ['草稿', '成品（水彩）']);
  assert.match(pictureReport(res, { sent: '群 1' }), /草稿画好了（800×600.*存在 作品\/画\/2026-11-06-黄昏-2-草稿\.png[\s\S]*照草稿用「水彩」上好色了（1408×1056.*今天还能上色 3 张[\s\S]*已发到群 1，发的是成品/);
  assert.match(previewHint(res), /草稿和成品.*成品是「2026-11-06-黄昏-2-成品\.jpg」，草稿是「2026-11-06-黄昏-2-草稿\.png」.*不占上色的张数/);
  // 想发草稿：pick = draft
  const d = await makePicture({ svg: '<svg/>', title: '海', paint: { style: '油画', pick: 'draft' } }, ctx('fish', fakeApi()));
  assert.equal(d.paint.pick, 'draft'); assert.equal(d.sendMime, 'image/png'); assert.ok(d.sendBuffer.equals(draftPng)); assert.equal(d.hold, false);
  assert.match(pictureReport(d, { sent: '私聊' }), /发的是草稿/);
  // 记账：单独一本，北京时间，不碰拍照的
  const usage = JSON.parse(fs.readFileSync(path.join(root, 'state', 'paint-usage.json'), 'utf8'));
  assert.deepEqual(usage, { day: '2026-11-06', fish: 2 }, '只有上成色的才记');
  assert.ok(!fs.existsSync(path.join(root, 'state', 'photo-usage.json')), '不占拍照的张数');
  assert.equal(paintUsedToday(root, 'fish', real), 2); assert.equal(paintUsedToday(root, 'sister', real), 0);
  ok('上色：草稿当参考图、提示词保持构图配色、换掉妹妹 / 姐姐、两张同编号存进画册、默认发成品、pick=draft 发草稿、单独记账');

  // 每人每天 4 张：第 5 张不调接口，草稿照样存；姐姐另算；北京时间第二天重新算
  await makePicture({ svg: '<svg/>', paint: { style: '厚涂' } }, ctx('fish', fakeApi()));
  await makePicture({ svg: '<svg/>', paint: { style: '厚涂' } }, ctx('fish', fakeApi()));
  calls = [];
  const fifth = await makePicture({ svg: '<svg/>', title: '第五张', paint: { style: '厚涂' } }, ctx('fish', fakeApi()));
  assert.equal(calls.length, 0, '超了不调接口');
  assert.match(fifth.paint.error, /今天已经上色 4 张了（每天 4 张），明天再上色吧/);
  assert.ok(fs.existsSync(fifth.saved.file), '超额也照样有草稿');
  const sis = await makePicture({ svg: '<svg/>', title: '橘子', paint: { style: '蜡笔', note: '姐姐和我' } }, ctx('sister', fakeApi()));
  assert.ok(sis.paint.painted, '姐姐另算');
  assert.match(calls[0].body.prompt, /画里的「我」是橘发女孩/); assert.doesNotMatch(calls[0].body.prompt, /妹妹|姐姐/);
  // 本机时钟快 3 小时：本机已经是北京 11-07 凌晨，真实还是 11-06 晚上 → 还算 11-06
  const H3 = 3 * 3600e3;
  const lateReal = Date.UTC(2026, 10, 6, 15, 30); // 北京 11-06 23:30
  const late = await makePicture({ svg: '<svg/>', paint: { style: '厚涂' } }, ctx('fish', fakeApi(), { skewMs: H3, nowMs: lateReal + H3 }));
  assert.match(late.paint.error, /今天已经上色 4 张/, '按真实的北京时间算日子');
  // config 能改、能关
  calls = [];
  const off = await makePicture({ svg: '<svg/>', paint: { style: '水彩' } }, ctx('sister', fakeApi(), { paintCfg: { enabled: false } }));
  assert.equal(calls.length, 0); assert.match(off.paint.error, /关着/);
  const two = { paintCfg: { dailyLimit: 1 } };
  assert.match((await makePicture({ svg: '<svg/>', paint: { style: '水彩' } }, ctx('sister', fakeApi(), two))).paint.error, /每天 1 张/);
  assert.equal(PAINT_DEFAULTS.dailyLimit, 4);
  const next = await makePicture({ svg: '<svg/>', paint: { style: '厚涂' } }, ctx('fish', fakeApi(), { nowMs: Date.UTC(2026, 10, 6, 16, 5) }));
  assert.ok(next.paint.painted, '北京时间第二天重新算');
  ok('限额：每人每天 4 张、姐姐另算、按真实北京时间、第二天重新算、config 能改张数能关');

  // 接口出错：给人话、Key 不出现、不记账，草稿照样在
  const before = paintUsedToday(root, 'sister', real);
  const e1 = await makePicture({ svg: '<svg/>', paint: { style: '水彩' } }, ctx('sister', fakeApi(429, { error: { code: 'SetLimitExceeded', message: `key ${KEY}` } }), { nowMs: real }));
  assert.match(e1.paint.error, /老大那边要去看一眼/); assert.ok(!JSON.stringify(e1.paint).includes(KEY));
  const e2 = await makePicture({ svg: '<svg/>', paint: { style: '水彩' } }, ctx('sister', async () => { throw new Error(`boom ${KEY}`); }, { nowMs: real }));
  assert.match(e2.paint.error, /连不上（boom \*\*\*）/); assert.ok(!e2.paint.error.includes(KEY));
  const e3 = await makePicture({ svg: '<svg/>', paint: { style: '水彩' } }, ctx('sister', fakeApi(400, { error: { code: 'OutputImageSensitive' } }), { nowMs: real }));
  assert.match(e3.paint.error, /不让画的东西/);
  const e4 = await makePicture({ svg: '<svg/>', paint: { style: '水彩' } }, ctx('sister', fakeApi(200, { data: [{ b64_json: Buffer.from('not an image').toString('base64') }] }), { nowMs: real }));
  assert.match(e4.paint.error, /取回来的图坏了/);
  const e5 = await makePicture({ svg: '<svg/>', paint: { style: '水彩' } }, ctx('sister', fakeApi(500, {}), { nowMs: real }));
  assert.match(e5.paint.error, /没上成色（500）/);
  for (const e of [e1, e2, e3, e4, e5]) { assert.ok(e.saved && fs.existsSync(e.saved.file)); assert.equal(e.hold, true); assert.ok(!/Error|undefined/.test(e.paint.error)); }
  assert.equal(paintUsedToday(root, 'sister', real), before, '没上成色不记账');
  // 不知道是谁画的（没接好）也不会出事
  assert.match((await makePicture({ svg: '<svg/>', paint: { style: '水彩' } }, ctx('', fakeApi()))).paint.error, /用不了/);
  // style 没写：先说，不画不占额度
  await assert.rejects(makePicture({ svg: '<svg/>', paint: { note: 'x' } }, ctx('fish', fakeApi())), (e) => e.reason === 'no-style' && /style/.test(e.message));
  ok('出错：没钥匙、额度停了、连不上、审核、坏图、别的状态码，都给人话，Key 不露，不记账，草稿照样存好');

  // file：把画好的那张再发一次，不重画、不占上色的张数
  calls = [];
  const again = await makePicture({ file: path.basename(res.paint.painted.saved.file) }, ctx('fish', fakeApi(), { render: async () => { throw new Error('不该重画'); } }));
  assert.equal(again.resend, true); assert.equal(calls.length, 0); assert.ok(again.sendBuffer.equals(jpeg(1408, 1056)));
  assert.match(pictureReport(again, { sent: '群 1' }), /把「2026-11-06-黄昏-2-成品\.jpg」发到群 1了/);
  await assert.rejects(makePicture({ file: '../../state/image-api-key.txt' }, ctx('fish', fakeApi())), (e) => e.reason === 'bad-file');
  await assert.rejects(makePicture({ file: 'C:\\x.png' }, ctx('fish', fakeApi())), (e) => e.reason === 'bad-file');
  await assert.rejects(makePicture({ file: '没有.png' }, ctx('fish', fakeApi())), (e) => e.reason === 'no-file' && /最近的几张：/.test(e.message));
  await assert.rejects(makePicture({ file: 'a.png', svg: '<svg/>' }, ctx('fish', fakeApi())), (e) => e.reason === 'file-and-source');
  ok('file：画好的那张直接再发（不重画、不占张数），只认「作品/画」里的文件名');

  // 提示词：常见画法多一句，自己写的原样；没提到她们就不加长相
  assert.match(buildPaintPrompt({ who: 'fish', style: '版画' }), /刻痕/);
  assert.match(buildPaintPrompt({ who: 'fish', style: '赛博朋克霓虹' }), /画法：赛博朋克霓虹。/);
  assert.doesNotMatch(buildPaintPrompt({ who: 'fish', style: '水彩', note: '一片海' }), /蓝色渐变长卷发/);
  assert.equal(paintSize(1024, 768, '1440x1080'), '1440x1080', 'config 可以写死尺寸');
  for (const [w, h] of [[1024, 768], [720, 1280], [2400, 300]]) {
    const [pw, ph] = paintSize(w, h).split('x').map(Number);
    assert.ok(pw * ph >= 921_600, '总像素不小于拍照在用的 720×1280');
    assert.ok(Math.abs(pw / ph - Math.min(4, Math.max(0.25, w / h))) < 0.05, '比例跟草稿一样');
  }
  ok('提示词：常见画法多写一句、自己写的原样用、没画她们不加长相；尺寸跟草稿比例');

  // 11-19：画法不定死。素描这类单色画法只照草稿的明暗，不照搬颜色；彩铅、水彩还是照草稿配色
  const sketch = buildPaintPrompt({ who: 'fish', style: '素描' });
  assert.match(sketch, /铅笔的黑白灰/); assert.match(sketch, /只照草稿的明暗/); assert.doesNotMatch(sketch, /配色就是这幅画的配色/);
  for (const s of ['速写', '炭笔人像', '钢笔线稿', '黑白漫画']) assert.ok(isMonoStyle(s), `${s} 是单色`);
  for (const s of ['水彩', '彩铅', '彩色速写', '油画', '漫画']) assert.ok(!isMonoStyle(s), `${s} 照草稿配色`);
  assert.match(buildPaintPrompt({ who: 'fish', style: '彩铅' }), /配色就是这幅画的配色/);
  assert.match(DRAW_TOOL.paintFields.style, /什么风格都行/); assert.match(DRAW_TOOL.paintFields.style, /素描/);
  ok('画法不定死：素描、速写这类只照明暗，带彩的照配色；工具说明写明什么风格都行');

  // 5.5 回的是 PNG：存之前转成 jpg（透明垫白）；jpg 原样；转不了也不丢图
  const pngIn = (() => { const c = createCanvas(40, 30); const g = c.getContext('2d'); g.fillStyle = '#f80'; g.fillRect(0, 0, 20, 30); return c.toBuffer('image/png'); })();
  const jpgOut = await toJpeg(pngIn);
  assert.equal(jpgOut[0], 0xff, '转成了 jpg');
  const back = await loadImage(jpgOut);
  assert.deepEqual([back.width, back.height], [40, 30], '尺寸不变');
  const px = (() => { const c = createCanvas(40, 30); const g = c.getContext('2d'); g.drawImage(back, 0, 0); return [...g.getImageData(30, 15, 1, 1).data.slice(0, 3)]; })();
  assert.ok(px.every((v) => v > 240), '透明的地方是白的，不是黑的');
  const j = jpeg(10, 10); assert.equal(await toJpeg(j), j, 'jpg 原样');
  const broken = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG-broken')]); assert.equal(await toJpeg(broken), broken, '坏图原样还回去');
  const viaApi = await paintPicture({ root: (() => { const r = tmp(); fs.mkdirSync(path.join(r, 'state')); fs.writeFileSync(path.join(r, 'state', 'image-api-key.txt'), 'k-test'); return r; })(), who: 'fish', png: pngIn, style: '素描', width: 40, height: 30, fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: [{ b64_json: pngIn.toString('base64') }] }) }) });
  assert.equal(viaApi.mime, 'image/jpeg', '上色回 PNG 也存成 jpg');
  ok('5.5 回的 PNG 存之前转 jpg（透明垫白、尺寸不变）；jpg、坏图原样');

  // 两边接线：同样的 paint / file 参数、各自是谁、上色没成先不发
  const whale = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
  const sister = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
  for (const [who, src] of [['fish', whale], ['sister', sister]]) {
    for (const f of Object.keys(DRAW_TOOL.paintFields)) assert.ok(src.includes(`DRAW_TOOL.paintFields.${f}`), `${who} 带上了 paint.${f}`);
    assert.ok(src.includes(`who: '${who}'`), `${who} 告诉上色是谁在画`);
    assert.ok(src.includes('!wantSend || res.hold') && src.includes('previewHint(res)') && src.includes('res.views.map('), `${who}：send:false / 上色没成时两张都给她看`);
  }
  assert.ok(whale.includes('getConfig()?.draw?.paint') && sister.includes('cfg.draw?.paint'), '各自的 config 里 draw.paint 能改能关');
  assert.ok(!/token|花费|妈妈/.test(JSON.stringify(DRAW_TOOL.paintFields)));
  ok('接线：两边 paint / file 同名同参数，各自的 config、各自记账');
}

// ⑩ 真 Edge 无头渲染（独立临时目录、不开调试端口）；跑前跑后核对抖音专用 Edge
{
  const edge = findEdge();
  const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 20000 }).trim();
  // 抖音专用 Edge 的主进程：命令行带 9227 调试端口、不是子进程（--type=）
  const douyinMain = () => ps(`(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match 'remote-debugging-port=9227' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.ProcessId }) -join ','`);
  const mine = () => Number(ps(`(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match 'qqbridge-draw-' } | Measure-Object).Count`));
  if (!edge || process.platform !== 'win32') {
    console.log('⏭️  跳过真 Edge 渲染：这台机器上没找到 Edge（或不是 Windows）');
  } else {
    const before = douyinMain();
    const t0 = Date.now();
    const svg = '<svg viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b1f6b"/><stop offset=".65" stop-color="#f08a3c"/><stop offset="1" stop-color="#1a1a1a"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/><circle cx="300" cy="430" r="60" fill="#ffd27a"/><rect y="500" width="800" height="100" fill="#111"/><text x="30" y="60" fill="#fff" font-size="40" font-family="sans-serif">黄昏</text></svg>';
    const r = await renderPicture({ svg });
    assert.deepEqual([r.width, r.height], [800, 600], '尺寸对');
    assert.ok(r.png.length > 2000 && r.png.length < DRAW_LIMITS.sendMaxBytes, `PNG 大小合理：${r.png.length}`);
    assert.deepEqual(pngSize(r.png), { width: 800, height: 600 });
    assert.ok(Date.now() - t0 < DRAW_LIMITS.timeoutMs, '15 秒内画完');
    assert.ok(r.png.length > 8000, '渐变和圆画上去了，不是一整块纯色（纯色 PNG 只有几百字节）');
    // 带脚本报错的 canvas：画面照出，报错带回来
    const r2 = await renderPicture({ html: '<canvas id=c width=300 height=200></canvas><script>const g=c.getContext("2d");g.fillStyle="#2a5";g.fillRect(0,0,300,200);nope.call();</script>', width: 300, height: 200 });
    assert.deepEqual([r2.width, r2.height], [300, 200]);
    assert.ok(r2.scriptErrors.some((e) => /nope is not defined/.test(e)), `脚本报错带回来了：${JSON.stringify(r2.scriptErrors)}`);
    // 2026-11-06 三支笔：canvas 里用 rough、getStroke、createNoise2D 各画一笔，不报错、真画上了；SVG 里的脚本也能用 rough.svg
    const pensHtml = '<canvas id=c width=400 height=300></canvas><script>const g=c.getContext("2d");g.fillStyle="#f4ecd8";g.fillRect(0,0,400,300);'
      + 'const noise=createNoise2D(()=>0.42);for(let x=0;x<400;x+=4)for(let y=0;y<300;y+=4){const n=noise(x/40,y/40);g.fillStyle=`rgba(80,60,40,${(n+1)*0.06})`;g.fillRect(x,y,4,4);}'
      + 'rough.canvas(c).circle(200,150,160,{fill:"#e85",fillStyle:"hachure",roughness:2,seed:3});'
      + 'const pts=[];for(let i=0;i<40;i++)pts.push([40+i*8,250+Math.sin(i/4)*20,0.3+i/80]);const o=getStroke(pts,{size:16});'
      + 'g.beginPath();o.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();g.fillStyle="#235";g.fill();</script>';
    const r3 = await renderPicture({ html: pensHtml, width: 400, height: 300 });
    assert.deepEqual(r3.scriptErrors, [], `三支笔都能用，没报错：${JSON.stringify(r3.scriptErrors)}`);
    assert.ok(r3.png.length > 15000, `纸纹、圆、笔刷线都画上了：${r3.png.length}`);
    const r4 = await renderPicture({ svg: '<svg id="s" viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg"><script>const s=document.getElementById("s");s.appendChild(rough.svg(s).rectangle(20,20,160,60,{fill:"#9cf",seed:1}));</script></svg>' });
    assert.deepEqual(r4.scriptErrors, [], 'SVG 里也能用 rough.svg');
    assert.ok(r4.png.length > 3000, `rough 的矩形画上了：${r4.png.length}`);
    // 退出干净：没有带本趟目录名的 Edge 残留，临时目录也删了
    // （2026-11-06：机器忙的时候，主进程退了以后渲染子进程还要一两秒才走完，等它们最多 8 秒再数）
    for (let i = 0; i < 8 && mine() > 0; i += 1) await new Promise((r) => setTimeout(r, 1000));
    assert.equal(mine(), 0, '没有残留的无头 Edge');
    assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('qqbridge-draw-')), [], '临时目录删干净');
    const after = douyinMain();
    assert.equal(after, before, `抖音专用 Edge 主进程号没变（前 ${before || '无'}，后 ${after || '无'}）`);
    ok(`真 Edge 渲染：800×600 PNG（${r.png.length} 字节，${Date.now() - t0} 毫秒），脚本报错带回，进程退干净，抖音 Edge 主进程号没变（${after || '当前没开'}）`);
  }
}

for (const d of tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 清不掉就算了 */ } }
console.log(`全部通过：${passed} 组`);
