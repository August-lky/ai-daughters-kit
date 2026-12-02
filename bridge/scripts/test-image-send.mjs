// 发图验货 + 找刚截的浏览器画面（2026-10-30 妈妈信箱 M18；src/image-check.js、bridge.js sendImageV2、mcp-snowluma-safe.js qq_send_browser_shot）。
// 全在内存和临时目录里：图是测试里自带的 16x16 JPEG / 8x8 PNG；端到端那段走 audit-bridge-harness（假网关、临时 ROOT），
// 不连 QQ、不碰 DSH 目录、不碰活的桥接。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BAD_IMAGE_TEXT, browserShotDirs, checkImageBase64, cleanBase64, findLatestImage, sniffImage } from '../src/image-check.js';
import { bridgeHarness } from './audit-bridge-harness.mjs';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'image-send-test-')); tmpDirs.push(d); return d; };

// ffmpeg testsrc 生成的真图（16x16 JPEG、8x8 PNG）
const JPEG = '/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAyAP/bAEMACBAQExATFhYWFhYWGhgaGxsbGhoaGhsbGx0dHSIiIh0dHRsbHR0gICIiJSYlIyMiIyYmKCgoMDAuLjg4OkVFU//EAHEAAQEAAAAAAAAAAAAAAAAAAAUGAQEBAQAAAAAAAAAAAAAAAAAGAwAQAAICAQMEAwEBAAAAAAAAAAIBAxESBQQAIhMxIVJhMkEUEQACAQIGAQMFAQAAAAAAAAABAgMRBCESEwUAMUEUImGSgUJSJLH/wAARCAAQABADARIAAhIAAxIA/9oADAMBAAIRAxEAPwCZ7MmnabCQGQSSAMjKMiTo8SFJrFqhPq+2/bXKGYYN5p+3X+iIMI44m7EqwEBt9Sq8PHFO22FrO+eWJJSa4SKHX6Wqv4jGlfnhzbt3mjuNFbKSQjyGbrHGgiOAqOaKY3C3iuF/iWFYCBiuu5aRq/s1AtfCig7NYXaPtnqzGrXS3ekQyAgKIDQkEZ8wqwB6oSBxXfbwdG3ISRAAxIh7gAAqweKLFLHqoiY+0svPBNXin1GaSIYJRqqaAjv8/wApfHgvbb25nFJZpZa96jlzhm8sSR9uJLLareCHVjvopyoxVAuFa0rSVv8APHLQQpO9+8mZjaen9P73yxawIkyoGye/zh88ptMsczXiTSJbPdaPskYBk0hXpipaox6FOf/Z';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAABAAAAAQBPJcTWAAAARUlEQVR4nJ2OQQqAQAwDZ8CH7dPWn+nLsrSICOLFOaQpIRCBgGk1t99oYoTE0nYVmNTzQL0ab34EAU5nnSFhsNfO47OxADXAGBs8WC7EAAAAAElFTkSuQmCC';
const b64 = (buf) => Buffer.from(buf).toString('base64');
const rejectReason = (input) => {
  try { checkImageBase64(input); } catch (error) { assert.equal(error.message, error.reason ? BAD_IMAGE_TEXT : error.message); return error.reason || error.message; }
  return null;
};

// ① 正常的 JPEG / PNG 能过，字节原样
{
  const j = checkImageBase64(JPEG);
  assert.equal(j.format, 'jpeg');
  assert.equal(j.buffer.toString('base64'), JPEG);
  const p = checkImageBase64(PNG);
  assert.equal(p.format, 'png');
  assert.equal(p.buffer.toString('base64'), PNG);
  ok('正常的 JPEG / PNG 能过，解出来的字节跟原图一样');
}

// ② 带 data: 前缀、夹换行空格的：去掉以后照常过（原来会把前缀字母当数据解，文件头就坏了）
{
  assert.equal(Buffer.from(`data:image/jpeg;base64,${JPEG}`, 'base64').subarray(0, 3).toString('hex') === 'ffd8ff', false, '对照：不去前缀直接解，文件头是坏的');
  for (const input of [`data:image/jpeg;base64,${JPEG}`, `  DATA:image/jpg;base64,${JPEG}\n`, JPEG.replace(/(.{60})/g, '$1\n'), JPEG.replace(/(.{10})/g, '$1 ')]) {
    const r = checkImageBase64(input);
    assert.equal(r.format, 'jpeg');
    assert.equal(r.buffer.toString('base64'), JPEG, '去掉前缀和空白后跟原图一样');
  }
  assert.equal(checkImageBase64(`data:image/png;base64,${PNG}`).format, 'png');
  assert.equal(cleanBase64('data:image/png;base64,ab-_\r\n cd'), 'ab+/cd', 'base64url 的 - _ 换回 + /');
  ok('带 data: 前缀、夹换行空格的，去掉后照常发，字节不坏');
}

// ③ 坏的 base64 都被拒，报错是人话
{
  assert.equal(rejectReason('这不是图片'), 'not-base64');
  assert.equal(rejectReason(`${JPEG.slice(0, 300)}，${JPEG.slice(300)}`), 'not-base64', '中间混进中文标点');
  assert.equal(rejectReason(`${JPEG.slice(0, 300)}*${JPEG.slice(300)}`), 'not-base64', '中间混进非法字符（原来 Node 会悄悄跳过）');
  assert.equal(rejectReason(`${JPEG.slice(0, 100)}=${JPEG.slice(100)}`), 'not-base64', '中间冒出 =');
  assert.equal(rejectReason('A'.repeat(4 * 40 + 1)), 'not-base64', '长度不对');
  assert.equal(rejectReason(b64('hello world, just some text')), 'not-image', '是 base64 但不是图');
  assert.equal(rejectReason(b64(Buffer.from([0xff, 0xd8]))), 'not-image', '太短');
  assert.equal(rejectReason(''), '图片数据为空');
  assert.equal(rejectReason('data:image/png;base64,'), '图片数据为空');
  assert.equal(rejectReason('  \n '), '图片数据为空');
  assert.match(BAD_IMAGE_TEXT, /不完整或不是图片/);
  assert.doesNotMatch(BAD_IMAGE_TEXT, /qq_send_browser_shot/, '11-07 浏览器工具拿掉了，别再指她去用');
  ok('坏的 base64（夹了非法字符、长度不对、不是图、空的）都被拒，报错照实说');
}

// ④ 截断的 JPEG / PNG 被拒（抄短一截）；带前缀的截断图也被拒
{
  const jb = Buffer.from(JPEG, 'base64');
  for (const keep of [0.95, 0.8, 0.5, 0.2]) assert.equal(rejectReason(b64(jb.subarray(0, Math.floor(jb.length * keep)))), 'jpeg-truncated', `留 ${keep}`);
  assert.equal(rejectReason(JPEG.slice(0, Math.floor(JPEG.length * 0.7) & ~3)), 'jpeg-truncated', '按字符抄短（4 的倍数）');
  assert.equal(rejectReason(`data:image/jpeg;base64,${JPEG.slice(0, 600)}`), 'jpeg-truncated', '带前缀 + 抄短');
  // 结尾后多几个补位字节的 JPEG 照样认（有的编码器会这样）
  assert.equal(checkImageBase64(b64(Buffer.concat([jb, Buffer.from([0, 0, 0, 0])]))).format, 'jpeg');
  const pb = Buffer.from(PNG, 'base64');
  assert.equal(rejectReason(b64(pb.subarray(0, pb.length - 20))), 'png-truncated');
  ok('截断的 JPEG / PNG（按字节、按字符、带前缀）都被拒；结尾后带补位的 JPEG 照样认');
}

// ⑤ 其他格式：GIF、WebP、BMP 认得；WebP / BMP 缺一截被拒
{
  const gif = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(20, 1), Buffer.from([0x3b])]);
  assert.equal(checkImageBase64(b64(gif)).format, 'gif');
  const webp = Buffer.alloc(40);
  webp.write('RIFF', 0, 'ascii'); webp.writeUInt32LE(32, 4); webp.write('WEBP', 8, 'ascii');
  assert.equal(checkImageBase64(b64(webp)).format, 'webp');
  assert.equal(rejectReason(b64(webp.subarray(0, 30))), 'webp-truncated');
  const bmp = Buffer.alloc(70);
  bmp.write('BM', 0, 'ascii'); bmp.writeUInt32LE(70, 2);
  assert.equal(checkImageBase64(b64(bmp)).format, 'bmp');
  assert.equal(rejectReason(b64(bmp.subarray(0, 40))), 'bmp-truncated');
  assert.equal(sniffImage(Buffer.from('<html><body>hi</body></html>')), '');
  assert.throws(() => checkImageBase64(JPEG, { maxBytes: 100 }), /大小上限/);
  ok('GIF / WebP / BMP 认得，WebP / BMP 缺一截被拒；超大小上限照旧拒');
}

// ⑥ 找刚截的图：dsh 程序目录本身（带 filename 截的）和 .playwright-mcp（不带 filename 的）都扫；dsh* 新目录也扫；不递归、不认别的文件
{
  const deps = tmp();
  const now = Date.now();
  const put = (rel, ageSec, body = 'x') => {
    const f = path.join(deps, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
    const t = new Date(now - ageSec * 1000);
    fs.utimesSync(f, t, t);
    return f;
  };
  put('dsh/.playwright-mcp/page-2026-10-28T13-33-34-339Z.jpeg', 151336);
  put('dsh/.playwright-mcp/page-2026-10-30T07-35-27-938Z.yml', 5);
  const wanted = put('dsh/wangfei-300.jpeg', 120);
  put('dsh/node_modules/pkg/logo.png', 1); // 下面一层：不扫
  put('other-app/shot.png', 1); // 不是 dsh* 目录：不扫
  put('dsh/notes.txt', 1);
  const dirs = browserShotDirs({ dependenciesDir: deps, configured: [] });
  assert.deepEqual(dirs, [path.join(deps, 'dsh', '.playwright-mcp'), path.join(deps, 'dsh')]);
  assert.equal(findLatestImage(dirs).full, wanted, '带 filename 截的那张（M18 里的 wangfei-300.jpeg）能找到');
  // DSH 升级换了目录名：dsh-next 下的更新的也认
  const newer = put('dsh-next/.playwright-mcp/page-new.png', 3);
  const dirs2 = browserShotDirs({ dependenciesDir: deps, configured: ['  '] });
  assert.ok(dirs2.includes(path.join(deps, 'dsh-next')) && dirs2.includes(path.join(deps, 'dsh-next', '.playwright-mcp')));
  assert.equal(findLatestImage(dirs2).full, newer);
  // 配置里写的目录排在最前面
  const cfgDir = path.join(tmp(), 'shots');
  assert.equal(browserShotDirs({ dependenciesDir: deps, configured: [cfgDir] })[0], cfgDir);
  // dependencies 目录不在：还是把老位置列出来（报错时能看到扫过哪），找不到返回 null
  const missing = path.join(tmp(), 'nope');
  const d3 = browserShotDirs({ dependenciesDir: missing });
  assert.deepEqual(d3, [path.join(missing, 'dsh', '.playwright-mcp'), path.join(missing, 'dsh')]);
  assert.equal(findLatestImage(d3), null);
  ok('截图目录：DSH 程序目录本身和 .playwright-mcp 都扫，dsh* 新目录跟上，不递归、不扫别的程序，配置的目录在最前');
}

// ⑦ MCP 工具接线：qq_send_image 说明里提醒别手抄；qq_send_browser_shot 用新扫描、报错带扫过的目录、保留 300 秒
{
  const src = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
  assert.match(src, /别手抄 base64/);
  assert.match(src, /import \{ browserShotDirs, findLatestImage \} from '\.\/image-check\.js';/);
  assert.match(src, /const shot = findLatestImage\(dirs\);/);
  assert.equal((src.match(/scannedDirsText\(dirs\)/g) || []).length, 2, '找不到和太旧两处报错都带扫过的目录');
  assert.match(src, /const maxAge = maxAgeSeconds \?\? 300;/);
  assert.ok(!/findLatestBrowserShot|DEFAULT_BROWSER_SHOT_DIR/.test(src), '旧的扫描去掉了');
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  assert.match(bridge, /buffer = checkImageBase64\(source\.base64, \{ maxBytes: MAX_MEDIA_BYTES \}\)\.buffer;/);
  ok('接线：工具说明、扫描、报错里的目录、300 秒限制、桥接 sendImageV2 用上验货');
}

// ⑧ 端到端（假网关）：坏图直接报错、不发；带前缀的好图发出去的是去掉前缀的原图
{
  const h = await bridgeHarness();
  const server = h.startConsoleServer();
  try {
    if (!server.listening) await new Promise((resolve) => { server.once('listening', resolve); });
    const port = server.address().port;
    const call = (body) => new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/send/image', method: 'POST', headers: { 'content-type': 'application/json', 'x-console-token': 'fixture-console-token' } }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(data) }); } catch { resolve({ status: res.statusCode, body: data }); } });
      });
      req.on('error', reject);
      req.setTimeout(15000, () => req.destroy(new Error('request hung')));
      req.end(JSON.stringify(body));
    });
    const sends = () => h.calls.http.filter((c) => /send_(group|private)_msg$/.test(c.url));
    const bad = await call({ key: 'group:456', base64: JPEG.slice(0, 600) });
    assert.equal(bad.status, 500, JSON.stringify(bad.body));
    assert.equal(bad.body.ok, false);
    assert.equal(bad.body.error, `发送图片失败：${BAD_IMAGE_TEXT}`);
    const bad2 = await call({ key: 'group:456', base64: b64('not an image at all') });
    assert.equal(bad2.body.error, `发送图片失败：${BAD_IMAGE_TEXT}`);
    assert.equal(sends().length, 0, '坏图一张都没交给网关');
    const good = await call({ key: 'group:456', base64: `data:image/jpeg;base64,${JPEG}` });
    assert.equal(good.status, 200, JSON.stringify(good.body));
    assert.equal(good.body.ok, true);
    assert.equal(good.body.bytes, Buffer.from(JPEG, 'base64').length);
    assert.equal(sends().length, 1);
    const seg = sends()[0].body.message.find((s) => s.type === 'image');
    assert.equal(seg.data.file, `base64://${JPEG}`, '发出去的是去掉前缀的原图');
    const png = await call({ key: 'group:456', base64: PNG });
    assert.equal(png.body.ok, true);
    ok('端到端：坏图直接报错、不交给网关；带前缀的好图发出去是原图；PNG 照常发');
  } finally {
    await new Promise((resolve) => { server.close(resolve); });
    await h.close();
  }
}

for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
console.log(`\n发图验货：${passed} 组全部通过`);
