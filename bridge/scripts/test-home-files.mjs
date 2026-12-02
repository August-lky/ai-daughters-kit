// 小鲸鱼读写自己家里的文件（src/home-files.js）的测试。
// 全部在临时目录造一个假的家；不碰真实的家，不往真实的 state 写东西。
// 最后一组会真的拉起一次 src/mcp-web-search-safe.js 只列工具清单（不调用任何工具），看门控。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import {
  createHomeFiles, createWhaleHomeFiles, brainsAt, homeFilesEnabled, registerHomeFiles,
  splitHomePath, globToRegExp, MAX_TEXT_BYTES, MAX_WRITES_PER_HOUR, HOME_FILE_TOOLS
} from '../src/home-files.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const txt = (r) => r.content.map((c) => c.text ?? `[${c.type}]`).join('\n');

// ── 造一个假的家 ──
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-files-'));
const brains = brainsAt(tmp);
const b = brains.brainOf('whale');
const HOME = b.home;
const OUTSIDE = path.join(tmp, '外面');
const put = (rel, body) => { fs.mkdirSync(path.dirname(rel), { recursive: true }); fs.writeFileSync(rel, body); };

put(path.join(HOME, '脑子', '长期', '日常.md'), '# 日常\n第一行\n第二行\n第三行\n');
put(path.join(HOME, '脑子', '笔记', '工具集.md'), '工具集原文\n');
put(path.join(HOME, '脑子', '笔记', '我是怎么做出来的.md'), '原文\n');
put(path.join(HOME, '脑子', '.索引', 'recall-log.jsonl'), '{"q":"索引里的话"}\n');
put(path.join(HOME, '聊天记录', '2026-10-30-群1.md'), '老大说：今天吃面\n');
put(path.join(OUTSIDE, 'secret.txt'), '外面的秘密\n');
put(path.join(tmp, 'sister', 'home', 'x.md'), '姐姐的家\n');
const files = createWhaleHomeFiles(brains);

const expectFail = async (promise, re, label) => {
  const r = await promise;
  assert.equal(r.isError, true, `${label}：应该被拒绝，实际：${txt(r).slice(0, 80)}`);

  if (re) assert.match(txt(r), re, label);

  return txt(r);
};

const noOpsWords = (s) => assert.ok(!/[A-Za-z]:\\|at .+:\d+:\d+|ENOENT|EPERM|EACCES|Error:|realpath|junction|symlink/.test(s), `报错里不该有运维词：${s}`);

// ── 1. 正常读写 ──
{
  const r = await files.read({ path: '脑子/长期/日常.md' });
  assert.ok(!r.isError);
  assert.match(txt(r), /第 1–4 行 \/ 共 4 行/);
  assert.match(txt(r), /第二行/);
  const r2 = await files.read({ path: String.raw`脑子\长期\日常.md`, offset: 3, limit: 1 });
  assert.match(txt(r2), /第 3–3 行/);
  assert.match(txt(r2), /第二行/);
  assert.match(txt(r2), /接着读用 offset=4/);
  assert.ok(!/第一行/.test(txt(r2)));
  ok('读文字：整读、offset/limit 分段、反斜杠路径也认');

  const w = await files.write({ path: '脑子/作品/新/笔记.md', content: '你好\n' });
  assert.ok(!w.isError, txt(w));
  assert.match(txt(w), /新文件/);
  assert.equal(fs.readFileSync(path.join(HOME, '脑子', '作品', '新', '笔记.md'), 'utf8'), '你好\n');
  const w2 = await files.write({ path: '脑子/作品/新/笔记.md', content: '换掉\n' });
  assert.match(txt(w2), /换掉了原来的内容/);
  const w3 = await files.write({ path: '脑子/作品/新/笔记.md', content: '接上\n', append: true });
  assert.match(txt(w3), /接在后面/);
  assert.equal(fs.readFileSync(path.join(HOME, '脑子', '作品', '新', '笔记.md'), 'utf8'), '换掉\n接上\n');
  assert.deepEqual(fs.readdirSync(path.join(HOME, '脑子', '作品', '新')), ['笔记.md'], '原子写不留临时文件');
  ok('写：新建自动建父文件夹、覆盖、append、不留临时文件');

  const l = await files.list({ path: '脑子' });
  assert.match(txt(l), /长期\//);
  const root = await files.list({});
  assert.match(txt(root), /脑子\//);
  const g = await files.list({ pattern: '**/*.md' });
  assert.match(txt(g), /脑子\/长期\/日常\.md/);
  const g2 = await files.list({ path: '脑子', pattern: '日常*' });
  assert.match(txt(g2), /长期\/日常\.md/);
  const s = await files.search({ query: '第二行' });
  assert.match(txt(s), /脑子\/长期\/日常\.md:3: 第二行/);
  const s2 = await files.search({ query: '今天吃面', path: '聊天记录' });
  assert.match(txt(s2), /聊天记录\/2026-10-30-群1\.md:1:/);
  const s3 = await files.search({ query: '索引里的话' });
  assert.match(txt(s3), /没搜到/, '搜索不翻 .索引');
  const one = await files.search({ query: '第三行', path: '脑子/长期/日常.md' });
  assert.match(txt(one), /日常\.md:4:/);
  ok('列目录、glob、搜索（含限定到文件夹 / 单个文件、跳过 .索引）');
}

// ── 2. 越界全拒 ──
{
  const bad = [
    '../外面/secret.txt', '脑子/../../外面/secret.txt', '..', String.raw`..\外面\secret.txt`,
    '/etc/passwd', String.raw`\\server\share\x.txt`, '//server/share/x.txt',
    String.raw`C:\Windows\win.ini`, 'D:/x.txt', 'c:x.txt', path.join(OUTSIDE, 'secret.txt'),
    'a.txt:stream', '脑子/长期/日常.md::$DATA', 'NUL', 'con.txt', 'com1', '脑子/尾巴.', '脑子/尾巴 /x.md', '脑子/尾巴./x.md', 'a\0b'
  ];

  for (const p of bad) {
    for (const [name, call] of [['read', () => files.read({ path: p })], ['write', () => files.write({ path: p, content: 'x' })],
      ['edit', () => files.edit({ path: p, old_text: 'a', new_text: 'b' })], ['list', () => files.list({ path: p })], ['search', () => files.search({ query: 'a', path: p })]]) {
      const msg = await expectFail(call(), null, `${name}(${JSON.stringify(p)})`);
      noOpsWords(msg);
    }
  }

  assert.ok(!fs.existsSync(path.join(tmp, 'x.txt')) && !fs.existsSync(path.join(OUTSIDE, 'x.txt')));
  assert.throws(() => splitHomePath('../x'));
  ok('越界：.. / 绝对路径 / 盘符 / UNC / 冒号 / 设备名 / 结尾点空格 全部读写改列搜都拒，且没写出去');
}

// ── 3. 指到家外面的链接 / 联接点 ──
{
  const made = [];
  const tryLink = (target, link, type) => { try { fs.symlinkSync(target, link, type); made.push(link);

 return true; } catch { return false; } };

  const junction = path.join(HOME, '脑子', '通外面');
  const okJ = tryLink(OUTSIDE, junction, 'junction');
  assert.ok(okJ, '应能建联接点 / 符号链接');
  const fileLink = path.join(HOME, '脑子', '外面的秘密.txt');
  const fileOk = tryLink(path.join(OUTSIDE, 'secret.txt'), fileLink, 'file');
  const inLink = path.join(HOME, '脑子', '通家里');
  assert.ok(tryLink(path.join(HOME, '脑子', '长期'), inLink, 'junction'));

  await expectFail(files.read({ path: '脑子/通外面/secret.txt' }), /不在你家里/, '读穿过联接点');
  await expectFail(files.write({ path: '脑子/通外面/新.txt', content: 'x' }), /不在你家里/, '写穿过联接点');
  await expectFail(files.write({ path: '脑子/通外面/secret.txt', content: '被改' }), /不在你家里/, '改写外面已有文件');
  await expectFail(files.edit({ path: '脑子/通外面/secret.txt', old_text: '外面', new_text: '里面' }), /不在你家里/, '改外面');
  await expectFail(files.list({ path: '脑子/通外面' }), /不在你家里/, '列联接点');
  await expectFail(files.search({ query: '秘密', path: '脑子/通外面' }), /不在你家里/, '搜联接点');
  assert.equal(fs.readFileSync(path.join(OUTSIDE, 'secret.txt'), 'utf8'), '外面的秘密\n');
  assert.ok(!fs.existsSync(path.join(OUTSIDE, '新.txt')));

  if (fileOk) await expectFail(files.read({ path: '脑子/外面的秘密.txt' }), /不在你家里/, '读指到外面的文件链接');

  // 目录列表里看不到指到外面的链接；通配符 / 搜索不顺着任何链接往下走
  assert.ok(!/通外面/.test(txt(await files.list({ path: '脑子' }))), '指到外面的链接在列表里不出现');
  assert.ok(!/secret/.test(txt(await files.list({ pattern: '**/*.txt' }))), 'glob 不穿过联接点');
  assert.match(txt(await files.search({ query: '外面的秘密' })), /没搜到/, '搜索不穿过联接点');
  assert.ok(!/日常/.test(txt(await files.list({ pattern: '**/日常.md' })).split('\n').filter((l) => /通家里/.test(l)).join('')), 'glob 连家里的链接也不往下走');
  // 家里的链接（指到家里别处）读得到
  assert.match(txt(await files.read({ path: '脑子/通家里/日常.md' })), /第二行/);
  // 绕过只读名单：家里的链接指到只读文件
  const roLink = path.join(HOME, '脑子', '绕一下.md');

  if (tryLink(path.join(HOME, '脑子', '笔记', '工具集.md'), roLink, 'file')) {
    await expectFail(files.write({ path: '脑子/绕一下.md', content: '改' }), /照看/, '从别名绕过只读名单');
    assert.equal(fs.readFileSync(path.join(HOME, '脑子', '笔记', '工具集.md'), 'utf8'), '工具集原文\n');
  }

  for (const l of made) { try { fs.rmSync(l, { force: true, recursive: false }); } catch { try { fs.rmdirSync(l); } catch { /* 留着也在 tmp 里 */ } } }

  ok('联接点 / 符号链接指到家外面：读写改列搜全拒，外面文件没被动，列表和 glob 不穿过链接，从别名绕只读名单也拦住');
}

// ── 4. 只读名单：拦写不拦读 ──
{
  const ro = ['脑子/.索引/recall-log.jsonl', '脑子/.索引/新.md', '脑子/笔记/工具集.md', '脑子/笔记/我是怎么做出来的.md', '聊天记录/2026-10-30-群1.md', '聊天记录/新的.md', '聊天记录/子/孙.md', '脑子/笔记/工具集.MD', String.raw`聊天记录\x.md`];

  for (const p of ro) {
    const msg = await expectFail(files.write({ path: p, content: '改' }), /照看/, `写 ${p}`);
    noOpsWords(msg);
    await expectFail(files.write({ path: p, content: '改', append: true }), /照看/, `追加 ${p}`);
  }

  await expectFail(files.edit({ path: '脑子/笔记/工具集.md', old_text: '工具集原文', new_text: '改' }), /照看/, '改工具集');
  await expectFail(files.edit({ path: '聊天记录/2026-10-30-群1.md', old_text: '吃面', new_text: '吃饭' }), /照看/, '改聊天记录');
  assert.equal(fs.readFileSync(path.join(HOME, '脑子', '笔记', '工具集.md'), 'utf8'), '工具集原文\n');
  assert.equal(fs.readFileSync(path.join(HOME, '聊天记录', '2026-10-30-群1.md'), 'utf8'), '老大说：今天吃面\n');
  assert.ok(!fs.existsSync(path.join(HOME, '聊天记录', '新的.md')));
  // 读不拦
  assert.match(txt(await files.read({ path: '脑子/笔记/工具集.md' })), /工具集原文/);
  assert.match(txt(await files.read({ path: '脑子/.索引/recall-log.jsonl' })), /索引里的话/);
  assert.match(txt(await files.read({ path: '聊天记录/2026-10-30-群1.md' })), /今天吃面/);
  assert.match(txt(await files.list({ path: '脑子/.索引' })), /recall-log/);
  // 同一个文件夹里别的笔记能写
  assert.ok(!(await files.write({ path: '脑子/笔记/别的.md', content: '可以' })).isError);
  ok('只读名单：.索引/**、工具集、我是怎么做出来的、聊天记录/** 拦写（大小写、反斜杠、追加、edit 都拦）不拦读；旁边别的笔记照写');

  // .bak / 隐藏 / 系统文件 / 可执行与图片后缀
  for (const p of ['脑子/长期/日常.md.bak', '脑子/长期/日常.bak-1030', '脑子/.藏起来.md', '脑子/desktop.ini', '脑子/Thumbs.db']) {
    await expectFail(files.write({ path: p, content: 'x' }), /藏起来|备份/, `写 ${p}`);
  }

  for (const p of ['脑子/作品/a.exe', '脑子/作品/a.bat', '脑子/作品/a.ps1', '脑子/作品/a.png', '脑子/作品/a.lnk', '脑子/作品/a.db']) {
    await expectFail(files.write({ path: p, content: 'x' }), /不替你写/, `写 ${p}`);
  }

  ok('.bak、点开头的隐藏文件、desktop.ini / Thumbs.db、可执行 / 脚本 / 图片 / 数据库后缀不写');
}

// ── 5. 暂停文件 ──
{
  const pause = path.join(tmp, 'state', 'brain-snapshots', 'whale', '暂停');
  fs.mkdirSync(path.dirname(pause), { recursive: true });
  fs.writeFileSync(pause, '');
  const msg = await expectFail(files.write({ path: '脑子/作品/暂停中.md', content: 'x' }), /收拾/, '暂停时写');
  noOpsWords(msg);
  await expectFail(files.edit({ path: '脑子/长期/日常.md', old_text: '第一行', new_text: '改' }), /收拾/, '暂停时改');
  assert.match(txt(await files.read({ path: '脑子/长期/日常.md' })), /第一行/, '暂停时读照常');
  assert.match(txt(await files.list({ path: '脑子' })), /长期/);
  assert.ok(!fs.existsSync(path.join(HOME, '脑子', '作品', '暂停中.md')));
  fs.writeFileSync(pause, JSON.stringify({ until: Date.now() - 1000 }));
  assert.ok(!(await files.write({ path: '脑子/作品/暂停中.md', content: 'x' })).isError, '到点自动失效');
  fs.writeFileSync(pause, JSON.stringify({ until: Date.now() + 3600e3 }));
  await expectFail(files.write({ path: '脑子/作品/暂停2.md', content: 'x' }), /收拾/, 'until 没到');
  fs.rmSync(pause);
  assert.ok(!(await files.write({ path: '脑子/作品/暂停2.md', content: 'x' })).isError, '删掉暂停文件后能写');
  ok('「暂停」文件：在就拦写和改（家常话），读照常；until 到点失效；删了就恢复');
}

// ── 6. 大小上限 ──
{
  const big = 'a'.repeat(MAX_TEXT_BYTES + 1);
  const msg = await expectFail(files.write({ path: '脑子/作品/大.md', content: big }), /最多写 200 KB/, '超限写');
  noOpsWords(msg);
  assert.ok(!fs.existsSync(path.join(HOME, '脑子', '作品', '大.md')));
  const zh = '字'.repeat(Math.ceil((MAX_TEXT_BYTES + 1) / 3));
  await expectFail(files.write({ path: '脑子/作品/大2.md', content: zh }), /最多写/, '按字节算，中文也超限');
  const exact = 'b'.repeat(MAX_TEXT_BYTES);
  assert.ok(!(await files.write({ path: '脑子/作品/刚好.md', content: exact })).isError, '刚好 200KB 能写');
  await expectFail(files.edit({ path: '脑子/长期/日常.md', old_text: '第一行', new_text: big }), /最多/, 'edit 的新文字超限');
  // 读：单次约 200KB，后面给 offset
  const lines = Array.from({ length: 3000 }, (_, i) => `第${i + 1}行${'x'.repeat(100)}`).join('\n');
  fs.writeFileSync(path.join(HOME, '脑子', '作品', '长.md'), lines);
  const r = txt(await files.read({ path: '脑子/作品/长.md', limit: 10_000 }));
  assert.ok(Buffer.byteLength(r, 'utf8') <= MAX_TEXT_BYTES + 2048, `单次读不超过约 200KB，实际 ${Buffer.byteLength(r, 'utf8')}`);
  assert.match(r, /接着读用 offset=\d+/);
  const next = Number(/offset=(\d+)/.exec(r)[1]);
  assert.match(txt(await files.read({ path: '脑子/作品/长.md', offset: next, limit: 1 })), new RegExp(`第${next}行`));
  // 默认 2000 行
  assert.match(txt(await files.read({ path: '脑子/作品/长.md' })), /第 1–\d+ 行 \/ 共 3000 行/);
  await expectFail(files.read({ path: '脑子/长期/日常.md', offset: 99 }), /只有 4 行/, 'offset 超出');
  ok('大小上限：写 200KB（按字节）、edit 新文字、读单次 200KB 自动给 offset 接着读');

  // 二进制不当文字读
  fs.writeFileSync(path.join(HOME, '脑子', '作品', '怪.dat'), Buffer.from([1, 2, 0, 3, 4]));
  await expectFail(files.read({ path: '脑子/作品/怪.dat' }), /不是文字/, '二进制');
  await expectFail(files.read({ path: '脑子/作品' }), /文件夹/, '读文件夹');
  await expectFail(files.write({ path: '脑子/作品', content: 'x' }), /文件夹/, '写文件夹');
  await expectFail(files.read({ path: '脑子/没有这个.md' }), /没有这个地方/, '不存在');
  await expectFail(files.read({ path: '脑子/长期/日常.md/下面' }), /挡着|没有/, '把文件当文件夹');
  ok('二进制、文件夹、不存在、把文件当文件夹：都是家常话');
}

// ── 7. edit 唯一性 ──
{
  const f = path.join(HOME, '脑子', '作品', '改.md');
  fs.writeFileSync(f, '苹果\n香蕉\n苹果派\n');
  const m = await expectFail(files.edit({ path: '脑子/作品/改.md', old_text: '苹果', new_text: '梨' }), /出现了 2 次/, '出现两次');
  noOpsWords(m);
  assert.equal(fs.readFileSync(f, 'utf8'), '苹果\n香蕉\n苹果派\n', '报错时文件不动');
  await expectFail(files.edit({ path: '脑子/作品/改.md', old_text: '葡萄', new_text: '梨' }), /没找到/, '找不到');
  await expectFail(files.edit({ path: '脑子/作品/改.md', old_text: '', new_text: '梨' }), /空的/, 'old 为空');
  await expectFail(files.edit({ path: '脑子/作品/改.md', old_text: '香蕉', new_text: '香蕉' }), /一模一样/, '没变化');
  await expectFail(files.edit({ path: '脑子/作品/没有.md', old_text: 'a', new_text: 'b' }), /没有这个地方/, '文件不存在');
  const good = await files.edit({ path: '脑子/作品/改.md', old_text: '苹果派', new_text: '梨子' });
  assert.ok(!good.isError, txt(good));
  assert.equal(fs.readFileSync(f, 'utf8'), '苹果\n香蕉\n梨子\n');
  const uniq = await files.edit({ path: '脑子/作品/改.md', old_text: '苹果\n香蕉', new_text: '桃' });
  assert.ok(!uniq.isError);
  assert.equal(fs.readFileSync(f, 'utf8'), '桃\n梨子\n');
  // 文件是 CRLF、她写 \n：自动对上
  fs.writeFileSync(path.join(HOME, '脑子', '作品', 'crlf.md'), '甲\r\n乙\r\n丙\r\n');
  assert.ok(!(await files.edit({ path: '脑子/作品/crlf.md', old_text: '甲\n乙', new_text: '甲\n乙乙' })).isError);
  assert.equal(fs.readFileSync(path.join(HOME, '脑子', '作品', 'crlf.md'), 'utf8'), '甲\r\n乙乙\r\n丙\r\n');
  ok('edit：必须唯一（多处 / 找不到 / 空 / 没变化都报错且不动文件）、多行唯一匹配、CRLF 自动对上');
}

// ── 8. 图片 ──
{
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fs.mkdirSync(path.join(HOME, '形象图'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '形象图', '她.png'), png);
  const r = await files.read({ path: '形象图/她.png' });
  assert.ok(!r.isError);
  const img = r.content.find((c) => c.type === 'image');
  assert.ok(img, '应返回 image 内容');
  assert.equal(img.mimeType, 'image/png');
  assert.equal(Buffer.from(img.data, 'base64').equals(png), true);
  fs.writeFileSync(path.join(HOME, '形象图', '假.jpg'), '其实是文字');
  await expectFail(files.read({ path: '形象图/假.jpg' }), /读不出来/, '后缀是图片内容不是');
  fs.writeFileSync(path.join(HOME, '形象图', '大.png'), Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024 + 1)]));
  await expectFail(files.read({ path: '形象图/大.png' }), /太大/, '图片过大');
  ok('图片：png 以 image 内容返回（mime 正确、数据一致）；假图、过大图拒绝');
}

// ── 9. 防刷屏：一小时写入次数 ──
{
  let t = 1_000_000;
  const f = createHomeFiles({ home: HOME, now: () => t });

  for (let i = 0; i < MAX_WRITES_PER_HOUR; i += 1) assert.ok(!(await f.write({ path: '脑子/作品/刷.md', content: String(i) })).isError);

  await expectFail(f.write({ path: '脑子/作品/刷.md', content: 'x' }), /写得有点多/, '超过次数');
  t += 3601e3;
  assert.ok(!(await f.write({ path: '脑子/作品/刷.md', content: 'y' })).isError, '过了一个钟头恢复');
  ok(`防刷屏：一个钟头最多 ${MAX_WRITES_PER_HOUR} 次写 / 改，过了恢复`);
}

// ── 10. 写入流水 ──
{
  const log = fs.readFileSync(path.join(tmp, 'state', 'home-files.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(log.some((r) => r.op === 'create' && r.path === '脑子/作品/新/笔记.md'));
  assert.ok(log.some((r) => r.op === 'edit'));
  assert.ok(log.every((r) => !('content' in r)), '流水里不存内容');
  ok('写 / 改有流水（只记路径和大小，不记内容），写在临时 state 里');
}

// ── 11. 工具注册 + 门控 ──
{
  assert.deepEqual([...HOME_FILE_TOOLS], ['home_list', 'home_read', 'home_search', 'home_write', 'home_edit']);
  const names = new Map();
  const fake = { tool: (n, d, schema, cb) => names.set(n, { d, schema, cb }) };
  registerHomeFiles(fake, z, files);
  assert.deepEqual([...names.keys()], [...HOME_FILE_TOOLS]);

  for (const n of names.keys()) assert.match(n, /^[\w-]{1,64}$/);

  const w = names.get('home_write');
  const out = await w.cb(z.object(w.schema).parse({ path: '脑子/作品/经注册.md', content: '好' }));
  assert.ok(!out.isError);
  assert.equal(fs.readFileSync(path.join(HOME, '脑子', '作品', '经注册.md'), 'utf8'), '好');

  // 工具说明里没有运维词
  for (const { d } of names.values()) assert.ok(!/realpath|junction|MCP|token|控制台/i.test(d), d);

  ok('五个工具都注册、名字合规、经注册的回调能写');

  assert.equal(homeFilesEnabled({}), true, 'DSH 起小鲸鱼：不带变量');
  assert.equal(homeFilesEnabled({ BILI_WATCHER: 'fish' }), true);
  assert.equal(homeFilesEnabled({ BILI_WATCHER: 'sister' }), false, '姐姐起的带 BILI_WATCHER=sister');
  assert.equal(homeFilesEnabled({ HOME_FILES_WHO: 'sister' }), false);
  assert.equal(homeFilesEnabled({ HOME_FILES_WHO: 'whale', BILI_WATCHER: 'sister' }), true, '显式写 whale 以显式为准');
  assert.equal(homeFilesEnabled({ HOME_FILES_WHO: 'whale' }), true);
  assert.equal(homeFilesEnabled({ HOME_FILES_WHO: 'off' }), false);
  const sisterSrc = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  assert.match(sisterSrc, /env: \{ BILI_WATCHER: 'sister', HOME_FILES_WHO: 'sister' \}/, '姐姐起服务时明说 HOME_FILES_WHO=sister');
  ok('门控：不带变量 = 小鲸鱼；BILI_WATCHER=sister / HOME_FILES_WHO=sister|off = 没有；sister.mjs 里写了明说的变量');

  // 真的拉起服务只列工具（不调用任何工具）
  const list = async (env) => {
    const transport = new StdioClientTransport({
      command: process.execPath, args: [path.join(ROOT, 'src', 'mcp-web-search-safe.js')], cwd: ROOT, stderr: 'pipe',
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(BILI_WATCHER|HOME_FILES_WHO)$/.test(k))), ...env }
    });
    const client = new Client({ name: 'home-files-test', version: '0.0.0' });

    try {
      await client.connect(transport);

      return (await client.listTools()).tools.map((x) => x.name);
    } finally { try { await client.close(); } catch { /* 关不掉就算了 */ } }
  };

  const whaleTools = await list({});

  for (const n of HOME_FILE_TOOLS) assert.ok(whaleTools.includes(n), `小鲸鱼的进程里应有 ${n}`);

  assert.ok(whaleTools.includes('web_search') && whaleTools.includes('pc_activity'), '原来的工具照在');
  const sisterTools = await list({ BILI_WATCHER: 'sister', HOME_FILES_WHO: 'sister' });

  for (const n of HOME_FILE_TOOLS) assert.ok(!sisterTools.includes(n), `姐姐的进程里不该有 ${n}`);

  assert.ok(sisterTools.includes('web_search') && sisterTools.includes('music_score'), '姐姐原来用的工具照在');
  const sisterOld = await list({ BILI_WATCHER: 'sister' });

  for (const n of HOME_FILE_TOOLS) assert.ok(!sisterOld.includes(n), '只带 BILI_WATCHER=sister 也看不到');

  ok('门控（真服务）：小鲸鱼进程有 home_*，姐姐进程（两种起法）看不到，其余工具不变');
}

// ── 12. 辅助 ──
{
  assert.ok(globToRegExp('**/*.md').test('a/b/c.md'));
  assert.ok(globToRegExp('**/*.md').test('c.md'));
  assert.ok(globToRegExp('*.md').test('c.md') && !globToRegExp('*.md').test('a/c.md'));
  assert.ok(globToRegExp('日?.md').test('日记.md'));
  assert.ok(!globToRegExp('a.md').test('aXmd'), '点要按字面');
  assert.throws(() => globToRegExp(''));
  // 真实配置里的只读名单对得上姐姐那套（脑子/.索引/**、工具集、我是怎么做出来的）+ 聊天记录
  const real = createWhaleHomeFiles();

  for (const p of ['脑子/.索引/vectors.db', '脑子/笔记/工具集.md', '脑子/笔记/我是怎么做出来的.md', '聊天记录/x.md']) assert.equal(real.isReadonlyRel(p), true, p);

  assert.equal(real.isReadonlyRel('脑子/笔记/别的.md'), false);
  ok('glob 转换；真实配置下的只读名单（只检查规则，不读写真实的家）');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 组`);
