// QQ 里的文件（src/qq-files.js）：下载、读字、收件夹、群文件，和两边（小鲸鱼桥接 / MCP、姐姐 MCP / 消息渲染）的接线。
// 假的 OneBot（call）、假的下载（fetchRaw）、假的看图（view）；不连 QQ、不联网、不碰真的收件夹（全在临时目录里）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import {
  FILE_LIMITS, extOf, classifyFile, sniffDangerous, sanitizeFileName, uniqueName, decodeText, readZipEntry, docxText, pageOf,
  pruneInbox, fileSegsOf, fileSegLabel, humanSize, createQqFiles, readFileReport, groupFilesReport, READ_FILE_TOOL, GROUP_FILES_TOOL, inboxDirOf
} from '../src/qq-files.js';
import { eventText } from '../sister/sister.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-files-test-'));
let passed = 0;
const failed = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✅ ${name}`); } catch (error) { failed.push(name); console.log(`❌ ${name}\n   ${error?.stack || error}`); }
}

// ── 小工具：拼一个最小 zip（docx）────────────────────────────────────────────
function makeZip(entries, { store = false } = {}) {
  const locals = [], centrals = [];
  let off = 0;

  for (const [name, content] of Object.entries(entries)) {
    const raw = Buffer.from(content);
    const data = store ? raw : zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04_03_4b_50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(store ? 0 : 8, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02_01_4b_50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(store ? 0 : 8, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nameBuf, data);
    centrals.push(ch, nameBuf);
    off += 30 + nameBuf.length + data.length;
  }

  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06_05_4b_50, 0); eocd.writeUInt16LE(Object.keys(entries).length, 8); eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);

  return Buffer.concat([...locals, cd, eocd]);
}

const DOC_XML = '<?xml version="1.0"?><w:document xmlns:w="x"><w:body>'
  + '<w:p><w:r><w:t>论文大纲</w:t></w:r></w:p>'
  + '<w:p><w:r><w:t xml:space="preserve">一、引言 &amp; 背景</w:t></w:r><w:r><w:tab/><w:t>（草稿）</w:t></w:r></w:p>'
  + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>格子A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>格子B</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  + '<w:p><w:r><w:t>第二行</w:t><w:br/><w:t>&#x4E09;&lt;完&gt;</w:t></w:r></w:p>'
  + '</w:body></w:document>';
const DOCX = makeZip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': DOC_XML });
const GBK = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xb4, 0xf3, 0xb8, 0xd9, 0x0a, 0x61, 0x62, 0x63]); // 「中文大纲\nabc」

// ── 假的 OneBot + 假的下载 ─────────────────────────────────────────────────
const GROUP = 700_001, OTHER_GROUP = 700_002, FRIEND = 800_001, SELF = 900_001;
function makeWorld() {
  const files = new Map(); // url -> Buffer
  const msgs = new Map();  // message_id -> get_msg 结果
  const calls = [];
  const fetches = [];
  const groupRoot = { files: [], folders: [] };
  const folders = new Map();
  const call = async (action, params) => {
    calls.push({ action, params });

    if (action === 'get_msg') {
      const m = msgs.get(params.message_id);

      if (!m) throw new Error('message not found');

      return m;
    }

    if (action === 'get_group_file_url') return { url: `https://files.example/g/${params.group_id}/${encodeURIComponent(params.file_id)}` };
    if (action === 'get_private_file_url') return { url: `https://files.example/p/${params.user_id}/${encodeURIComponent(params.file_id)}` };
    if (action === 'get_group_root_files') return groupRoot;
    if (action === 'get_group_files_by_folder') return folders.get(params.folder_id) || { files: [], folders: [] };

    throw new Error(`没想到会调 ${action}`);
  };

  const fetchRaw = async (url, maxBytes) => {
    fetches.push(url);
    const b = files.get(url);

    if (!b) return { statusCode: 404, buffer: Buffer.alloc(0) };
    if (b.length > maxBytes) { const e = new Error(`图片超过大小限制（${maxBytes} 字节）`); e.code = 'TOO_LARGE'; throw e; }

    return { statusCode: 200, buffer: b };
  };

  const groupMsg = (id, seg, groupId = GROUP) => msgs.set(id, { message_id: id, message_type: 'group', group_id: groupId, user_id: 111, sender: { user_id: 111, card: '老大' }, message: [{ type: 'text', data: { text: '看看' } }, { type: 'file', data: seg }] });
  const privMsg = (id, seg, extra = {}) => msgs.set(id, { message_id: id, message_type: 'private', user_id: FRIEND, sender: { user_id: FRIEND, nickname: '朋友' }, message: [{ type: 'file', data: seg }], ...extra });
  const putGroupFile = (fileId, buf, groupId = GROUP) => files.set(`https://files.example/g/${groupId}/${encodeURIComponent(fileId)}`, buf);
  const putPrivFile = (fileId, buf, userId = FRIEND) => files.set(`https://files.example/p/${userId}/${encodeURIComponent(fileId)}`, buf);

  return { files, msgs, calls, fetches, call, fetchRaw, groupMsg, privMsg, putGroupFile, putPrivFile, groupRoot, folders };
}

let n = 0;
function makeFiles(world, opts = {}) {
  n += 1;
  const home = path.join(TMP, `home${n}`);
  const inboxDir = path.join(home, '脑子', '收件');
  const trashDir = path.join(TMP, `trash${n}`);
  const view = async (buf) => ({ ok: true, buffer: buf, mimeType: 'image/png', note: '' });

  return { inboxDir, trashDir, home, qf: createQqFiles({ call: world.call, fetchRaw: world.fetchRaw, view, inboxDir, trashDir, homeDir: home, ...opts }) };
}

// ── 纯函数 ──────────────────────────────────────────────────────────────────
await test('文件分类：文字 / docx / pdf / 图 / 程序和压缩包 / 其他', () => {
  assert.equal(extOf('大纲.MD'), 'md');
  assert.equal(classifyFile('大纲.md'), 'text');
  assert.equal(classifyFile('a.txt'), 'text');
  assert.equal(classifyFile('论文.docx'), 'docx');
  assert.equal(classifyFile('x.pdf'), 'pdf');
  assert.equal(classifyFile('x.JPG'), 'image');

  for (const bad of ['a.exe', 'b.bat', 'c.ps1', 'd.msi', 'e.zip', 'f.rar', 'g.7z', 'h.lnk', 'i.js', 'j.tar.gz']) assert.equal(classifyFile(bad), 'blocked', bad);

  assert.equal(classifyFile('k.doc'), 'other');
  assert.equal(classifyFile('没有扩展名'), 'other');
});

await test('危险类型嗅探：改了扩展名的程序 / 压缩包也认得出；docx 本身是 zip 放过', () => {
  assert.match(sniffDangerous(Buffer.from('MZ\u0090\u0000rest'), 'text'), /程序/);
  assert.match(sniffDangerous(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1]), 'pdf'), /程序/);
  assert.match(sniffDangerous(Buffer.from('PK\u0003\u0004xx'), 'text'), /压缩包/);
  assert.match(sniffDangerous(Buffer.from('Rar!\u001A\u0007'), 'image'), /压缩包/);
  assert.equal(sniffDangerous(DOCX, 'docx'), '');
  assert.equal(sniffDangerous(Buffer.from('# 标题\n正文'), 'text'), '');
});

await test('文件名清洗：只留名字、去掉路径 / 控制字符 / 保留名，太长截短保留扩展名', () => {
  assert.equal(sanitizeFileName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFileName(String.raw`C:\Windows\evil.md`), 'evil.md');
  assert.equal(sanitizeFileName('a<b>:c"d|e?f*.md'), 'a_b__c_d_e_f_.md');
  assert.equal(sanitizeFileName('x\u0000y\u202E.txt'), 'xy.txt');
  assert.equal(sanitizeFileName('con.txt'), '_con.txt');
  assert.equal(sanitizeFileName('...'), '文件');
  assert.equal(sanitizeFileName('', '群文件'), '群文件');
  assert.equal(sanitizeFileName('a..md'), 'a.md');
  const long = sanitizeFileName(`${'长'.repeat(300)}.docx`);
  assert.ok([...long].length <= 120 && long.endsWith('.docx'), long);
});

await test('同名加序号', () => {
  const d = path.join(TMP, 'uniq');
  fs.mkdirSync(d, { recursive: true });
  assert.equal(uniqueName(d, '大纲.md'), '大纲.md');
  fs.writeFileSync(path.join(d, '大纲.md'), '1');
  assert.equal(uniqueName(d, '大纲.md'), '大纲 (2).md');
  fs.writeFileSync(path.join(d, '大纲 (2).md'), '2');
  assert.equal(uniqueName(d, '大纲.md'), '大纲 (3).md');
  fs.writeFileSync(path.join(d, 'README'), '1');
  assert.equal(uniqueName(d, 'README'), 'README (2)');
});

await test('文字解码：UTF-8 / GBK / UTF-16 BOM / 二进制', () => {
  assert.deepEqual(decodeText(Buffer.from('中文 abc', 'utf8')), { text: '中文 abc', encoding: 'utf-8' });
  assert.deepEqual(decodeText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('带 BOM')])), { text: '带 BOM', encoding: 'utf-8' });
  assert.deepEqual(decodeText(GBK), { text: '中文大纲\nabc', encoding: 'gbk' });
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('UTF16 中', 'utf16le')])).text, 'UTF16 中');
  const be = Buffer.from('大', 'utf16le').swap16();
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xfe, 0xff]), be])).text, '大');
  assert.equal(decodeText(Buffer.alloc(2000)).binary, true);
});

await test('docx：段落一行一段、表格每格一段、实体和换行', () => {
  const t = docxText(DOCX);
  assert.equal(t, '论文大纲\n一、引言 & 背景\t（草稿）\n格子A\n格子B\n第二行\n三<完>');
  assert.equal(docxText(makeZip({ 'word/document.xml': DOC_XML }, { store: true })), t);
  assert.throws(() => docxText(makeZip({ 'a.txt': 'x' })), /找不到正文/);
  assert.throws(() => readZipEntry(Buffer.from('不是 zip，长度凑够二十二个字节以上了'), 'x'), /不是有效的 zip/);
  // 压缩炸弹：解出来超过上限就停
  const bomb = makeZip({ 'word/document.xml': 'a'.repeat(200_000) });
  assert.throws(() => readZipEntry(bomb, 'word/document.xml', { maxBytes: 1000 }));
});

await test('分页：offset、尽量停在换行、more', () => {
  const text = Array.from({ length: 100 }, (_, i) => `第${i}行：${'字'.repeat(40)}`).join('\n');
  const p1 = pageOf(text, 0, 2000);
  assert.ok(p1.more && p1.start === 0 && p1.end <= 2000 && text[p1.end - 1] === '\n');
  const p2 = pageOf(text, p1.end, 2000);
  assert.equal(p2.start, p1.end);
  assert.ok(p2.text.startsWith('第'));
  const last = pageOf(text, text.length - 10, 2000);
  assert.equal(last.more, false);
  assert.equal(pageOf(text, text.length + 50, 2000).text, '');
  // 不从一个字的半截开始
  const emoji = `a${'😀'.repeat(5)}`;
  assert.equal(pageOf(emoji, 2, 100).start, 1);
});

await test('消息里的文件段 → 列表和给她看的样子', () => {
  const segs = [{ type: 'text', data: { text: 'hi' } }, { type: 'file', data: { file: '大纲.md', name: '大纲.md', file_id: '/abc', id: '/abc', file_size: 12_600, size: 12_600, url: '', file_hash: 'h1' } }];
  assert.deepEqual(fileSegsOf(segs), [{ fileId: '/abc', name: '大纲.md', size: 12_600, url: '', fileHash: 'h1', busid: null }]);
  assert.equal(fileSegLabel(segs[1].data), '[文件：大纲.md 12.3KB，可以用 qq_read_file 打开]');
  assert.equal(fileSegLabel({}), '[文件，可以用 qq_read_file 打开]');
  assert.equal(fileSegLabel({ name: 'a]b\n.md' }), '[文件：ab.md，可以用 qq_read_file 打开]');
  assert.equal(humanSize(3 * 1024 * 1024), '3.0MB');
});

// ── 主体：假 OneBot ─────────────────────────────────────────────────────────
await test('群里的 .md：get_msg → get_group_file_url（参数对）→ 下载 → 存进收件夹 → 给字', async () => {
  const w = makeWorld();
  const text = '# 论文大纲\n一、引言\n二、方法\n';
  w.groupMsg(101, { file: '论文大纲.md', name: '论文大纲.md', file_id: '/g-1', file_size: Buffer.byteLength(text), url: '' });
  w.putGroupFile('/g-1', Buffer.from(text));
  const { qf, inboxDir } = makeFiles(w);
  const r = await qf.readFile({ messageId: '#101', expect: { kind: 'group', id: GROUP } });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.kind, 'text');
  assert.equal(r.text, text);
  assert.equal(r.rel, '脑子/收件/论文大纲.md');
  assert.equal(fs.readFileSync(path.join(inboxDir, '论文大纲.md'), 'utf8'), text);
  assert.deepEqual(w.calls.map((c) => c.action), ['get_msg', 'get_group_file_url']);
  assert.deepEqual(w.calls[0].params, { message_id: 101 });
  assert.deepEqual(w.calls[1].params, { group_id: GROUP, file_id: '/g-1' }); // 没 busid 就不传（SnowLuma 默认 102）
  const rep = readFileReport(r);
  assert.match(rep.text, /论文大纲\.md/);
  assert.match(rep.text, /二、方法/);
  assert.match(rep.text, /读完了/);
  assert.equal(rep.isError, false);
});

await test('私聊文件：get_private_file_url 带 user_id / file_id / file_hash；她自己发的按 target_id 找对方', async () => {
  const w = makeWorld();
  w.privMsg(201, { name: '笔记.txt', file_id: 'p-1', file_size: 6, file_hash: 'hash-1' });
  w.putPrivFile('p-1', Buffer.from('私聊里的字'));
  const { qf } = makeFiles(w, { selfId: SELF });
  const r = await qf.readFile({ messageId: 201 });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.text, '私聊里的字');
  assert.deepEqual(w.calls[1], { action: 'get_private_file_url', params: { user_id: FRIEND, file_id: 'p-1', file_hash: 'hash-1' } });
  // 她自己发出去的那条：user_id 是她自己，对方在 target_id
  w.msgs.set(202, { message_id: 202, message_type: 'private', user_id: SELF, target_id: FRIEND, sender: { user_id: SELF }, message: [{ type: 'file', data: { name: '回给你的.md', file_id: 'p-2', file_hash: 'h2' } }] });
  w.putPrivFile('p-2', Buffer.from('ok'));
  const r2 = await qf.readFile({ messageId: 202 });
  assert.equal(r2.ok, true, r2.reason);
  assert.equal(w.calls.at(-1).params.user_id, FRIEND);
});

await test('消息不属于现在这个会话：不下载', async () => {
  const w = makeWorld();
  w.groupMsg(301, { name: 'a.md', file_id: '/x' }, OTHER_GROUP);
  w.putGroupFile('/x', Buffer.from('x'), OTHER_GROUP);
  const { qf } = makeFiles(w);
  const r = await qf.readFile({ messageId: 301, expect: { kind: 'group', id: GROUP } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /不在你现在这个聊天里/);
  const r2 = await qf.readFile({ messageId: 301, expect: { kind: 'private', id: FRIEND } });
  assert.equal(r2.ok, false);
  assert.equal(w.fetches.length, 0);
  // 没文件的消息、找不到的消息
  w.msgs.set(302, { message_id: 302, message_type: 'group', group_id: GROUP, message: [{ type: 'text', data: { text: 'hi' } }] });
  assert.match((await qf.readFile({ messageId: 302 })).reason, /没有文件/);
  assert.match((await qf.readFile({ messageId: 999 })).reason, /找不到这条消息/);
  assert.match((await qf.readFile({ messageId: 'abc' })).reason, /消息号不对/);
  assert.match((await qf.readFile({})).reason, /messageId/);
});

await test('GBK 文本自己认出来', async () => {
  const w = makeWorld();
  w.groupMsg(401, { name: '旧大纲.txt', file_id: '/gbk', file_size: GBK.length });
  w.putGroupFile('/gbk', GBK);
  const { qf } = makeFiles(w);
  const r = await qf.readFile({ messageId: 401 });
  assert.equal(r.text, '中文大纲\nabc');
  assert.equal(r.encoding, 'gbk');
  assert.match(readFileReport(r).text, /GBK/);
});

await test('Word（.docx）读出字', async () => {
  const w = makeWorld();
  w.groupMsg(501, { name: '论文大纲.docx', file_id: '/docx', file_size: DOCX.length });
  w.putGroupFile('/docx', DOCX);
  const { qf } = makeFiles(w);
  const r = await qf.readFile({ messageId: 501 });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.kind, 'docx');
  assert.match(r.text, /^论文大纲\n一、引言 & 背景/);
});

await test('太大：消息里写着的大小超了不下载；下载时超了也停', async () => {
  const w = makeWorld();
  w.groupMsg(601, { name: '大.md', file_id: '/big', file_size: FILE_LIMITS.maxBytes + 1 });
  const { qf } = makeFiles(w);
  const r = await qf.readFile({ messageId: 601 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /太大了/);
  assert.equal(w.fetches.length, 0);
  // 消息里没写大小，下载时才发现
  const w2 = makeWorld();
  w2.groupMsg(602, { name: '大2.md', file_id: '/big2' });
  w2.putGroupFile('/big2', Buffer.alloc(3000, 0x61));
  const { qf: qf2, inboxDir } = makeFiles(w2, { limits: { maxBytes: 1000 } });
  const r2 = await qf2.readFile({ messageId: 602 });
  assert.equal(r2.ok, false);
  assert.match(r2.reason, /太大了/);
  assert.equal(fs.existsSync(path.join(inboxDir, '大2.md')), false);
});

await test('危险类型被拒：扩展名是程序 / 压缩包不下载；改了扩展名的也不留', async () => {
  const w = makeWorld();
  w.groupMsg(701, { name: '好东西.exe', file_id: '/exe' });
  w.groupMsg(702, { name: '资料.zip', file_id: '/zip' });
  w.groupMsg(703, { name: '其实是程序.txt', file_id: '/fake' });
  w.putGroupFile('/fake', Buffer.from('MZ\u0090\u0000 this program cannot be run'));
  const { qf, inboxDir } = makeFiles(w);

  for (const id of [701, 702]) {
    const r = await qf.readFile({ messageId: id });
    assert.equal(r.ok, false);
    assert.equal(r.blocked, true);
    assert.match(r.reason, /不下载/);
  }

  assert.equal(w.fetches.length, 0);
  assert.equal(w.calls.filter((c) => c.action === 'get_group_file_url').length, 0);
  const r3 = await qf.readFile({ messageId: 703 });
  assert.equal(r3.ok, false);
  assert.equal(r3.blocked, true);
  assert.equal(fs.existsSync(path.join(inboxDir, '其实是程序.txt')), false);
});

await test('同名不覆盖加序号；同一个文件再读不重新下载；offset 翻页', async () => {
  const w = makeWorld();
  const long = Array.from({ length: 60 }, (_, i) => `第${i}段：${'文'.repeat(30)}`).join('\n');
  w.groupMsg(801, { name: '大纲.md', file_id: '/v1' });
  w.groupMsg(802, { name: '大纲.md', file_id: '/v2' });
  w.putGroupFile('/v1', Buffer.from(long));
  w.putGroupFile('/v2', Buffer.from('第二版'));
  const { qf, inboxDir } = makeFiles(w, { limits: { pageChars: 500 } });
  const a = await qf.readFile({ messageId: 801 });
  assert.equal(a.more, true);
  assert.ok(a.end <= 500);
  const b = await qf.readFile({ messageId: 802 });
  assert.equal(b.renamed, '大纲 (2).md');
  assert.match(readFileReport(b).text, /大纲 \(2\)\.md/);
  assert.equal(fs.readFileSync(path.join(inboxDir, '大纲.md'), 'utf8'), long);
  assert.equal(fs.readFileSync(path.join(inboxDir, '大纲 (2).md'), 'utf8'), '第二版');
  const fetched = w.fetches.length;
  const next = await qf.readFile({ messageId: 801, offset: a.end });
  assert.equal(next.reused, true);
  assert.equal(next.start, a.end);
  assert.equal(w.fetches.length, fetched); // 没重新下载
  assert.equal(next.text, long.slice(a.end, next.end));
  assert.match(readFileReport(a).text, new RegExp(`offset: ${a.end}`));
  const end = await qf.readFile({ messageId: 801, offset: long.length + 5 });
  assert.match(end.note, /读到头/);
});

await test('按 fileId 打开群文件（最外层没有就去文件夹里找，busid 带上）', async () => {
  const w = makeWorld();
  w.groupRoot.files.push({ file_id: '/root-1', file_name: '外面.md', busid: 102, file_size: 3, upload_time: 1_761_800_000, uploader_name: '老大' });
  w.groupRoot.folders.push({ folder_id: '/fd1', folder_name: '论文', total_file_count: 1 });
  w.folders.set('/fd1', { files: [{ file_id: '/in-1', file_name: '里面.md', busid: 104, file_size: 6 }], folders: [] });
  w.putGroupFile('/in-1', Buffer.from('里面的'));
  const { qf } = makeFiles(w);
  const r = await qf.readFile({ groupId: GROUP, fileId: '/in-1' });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.name, '里面.md');
  assert.equal(r.text, '里面的');
  assert.deepEqual(w.calls.find((c) => c.action === 'get_group_files_by_folder').params, { group_id: GROUP, folder_id: '/fd1' });
  assert.deepEqual(w.calls.find((c) => c.action === 'get_group_file_url').params, { group_id: GROUP, file_id: '/in-1', busid: 104 });
  assert.match((await qf.readFile({ fileId: '/in-1' })).reason, /哪个群/);
});

await test('列群文件 + 给她看的话', async () => {
  const w = makeWorld();
  w.groupRoot.files.push(
    { file_id: '/a', file_name: '旧的.md', file_size: 100, upload_time: 1_761_700_000, uploader_name: '甲' },
    { file_id: '/b', file_name: '新的.docx', file_size: 2048, upload_time: 1_761_800_000, uploader: 123 },
    { file_id: '/c', file_name: '软件.exe', file_size: 1, upload_time: 1 }
  );
  w.groupRoot.folders.push({ folder_id: '/fd', folder_name: '资料', total_file_count: 3 });
  const { qf } = makeFiles(w);
  const r = await qf.listGroupFiles({ groupId: GROUP });
  assert.equal(r.ok, true);
  assert.deepEqual(w.calls[0], { action: 'get_group_root_files', params: { group_id: GROUP } });
  assert.equal(r.files.length, 3);
  assert.deepEqual(r.folders, [{ folderId: '/fd', name: '资料', count: 3 }]);
  const rep = groupFilesReport(r).text;
  assert.ok(rep.indexOf('新的.docx') < rep.indexOf('旧的.md'), '新传的排前面');
  assert.match(rep, /fileId: \/b/);
  assert.match(rep, /folderId: \/fd/);
  assert.match(rep, /软件\.exe.*不能打开/);
  const sub = await qf.listGroupFiles({ groupId: GROUP, folderId: '/fd' });
  assert.equal(sub.ok, true);
  assert.deepEqual(w.calls.at(-1), { action: 'get_group_files_by_folder', params: { group_id: GROUP, folder_id: '/fd' } });
  assert.match(groupFilesReport(sub).text, /空的/);
  assert.equal((await qf.listGroupFiles({})).ok, false);
});

await test('图片直接给看；PDF / 其他先存下来', async () => {
  const w = makeWorld();
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  w.groupMsg(901, { name: '图.png', file_id: '/png' });
  w.groupMsg(902, { name: '论文.pdf', file_id: '/pdf' });
  w.groupMsg(903, { name: '老格式.doc', file_id: '/doc' });
  w.putGroupFile('/png', png);
  w.putGroupFile('/pdf', Buffer.from('%PDF-1.7 ...'));
  w.putGroupFile('/doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]));
  const { qf, inboxDir } = makeFiles(w);
  const img = await qf.readFile({ messageId: 901 });
  const rep = readFileReport(img);
  assert.equal(rep.image.mimeType, 'image/png');
  assert.equal(Buffer.from(rep.image.data, 'base64').equals(png), true);
  const pdf = await qf.readFile({ messageId: 902 });
  assert.equal(pdf.ok, true);
  assert.ok(fs.existsSync(path.join(inboxDir, '论文.pdf')));
  assert.match(readFileReport(pdf).text, /PDF/);
  assert.match(readFileReport(pdf, { reader: 'sister' }).text, /Read/);
  const doc = await qf.readFile({ messageId: 903 });
  assert.match(readFileReport(doc).text, /\.doc/);
});

await test('下载地址拿不到 / 下载失败：说清楚，不抛错', async () => {
  const w = makeWorld();
  w.groupMsg(1001, { name: 'a.md', file_id: '/gone' }); // 没放文件：404
  const { qf } = makeFiles(w);
  const r = await qf.readFile({ messageId: 1001 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /404/);
  const w2 = makeWorld();
  w2.groupMsg(1002, { name: 'b.md', file_id: '/x' });
  const qf2 = createQqFiles({ call: async (a, p) => { if (a === 'get_msg') return w2.msgs.get(p.message_id);

 throw new Error('boom'); }, fetchRaw: w2.fetchRaw, inboxDir: path.join(TMP, 'noUrl') });
  const r2 = await qf2.readFile({ messageId: 1002 });
  assert.equal(r2.ok, false);
  assert.match(r2.reason, /下载地址/);
  const qf3 = createQqFiles({ call: w2.call, fetchRaw: async () => { throw new Error('网断了'); }, inboxDir: path.join(TMP, 'netErr') });
  assert.match((await qf3.readFile({ messageId: 1002 })).reason, /网断了/);
});

await test('收件夹满了：最旧的挪进回收站，刚存的不动；回收站里过期的清掉', () => {
  const inboxDir = path.join(TMP, 'prune', '收件');
  const trashDir = path.join(TMP, 'prune', 'trash');
  fs.mkdirSync(inboxDir, { recursive: true });
  fs.mkdirSync(trashDir, { recursive: true });
  const now = Date.now();

  for (let i = 0; i < 5; i += 1) {
    const f = path.join(inboxDir, `f${i}.md`);
    fs.writeFileSync(f, 'x'.repeat(10));
    const t = new Date(now - (10 - i) * 60e3);
    fs.utimesSync(f, t, t);
  }

  fs.writeFileSync(path.join(inboxDir, '.收件记录.json'), JSON.stringify({ 'group:/0': { file: 'f0.md', at: 1 }, 'group:/4': { file: 'f4.md', at: 2 } }));
  const old = path.join(trashDir, 'old.md');
  fs.writeFileSync(old, 'old');
  const t40 = new Date(now - 40 * 24 * 3600e3);
  fs.utimesSync(old, t40, t40);
  const r = pruneInbox({ inboxDir, trashDir, maxFiles: 3, keep: ['f0.md'], now });
  assert.deepEqual(r.moved, ['f1.md', 'f2.md']);
  assert.equal(r.purged, 1);
  assert.deepEqual(fs.readdirSync(inboxDir).filter((x) => !x.startsWith('.')).sort(), ['f0.md', 'f3.md', 'f4.md']);
  assert.equal(fs.readdirSync(trashDir).filter((x) => x.endsWith('f1.md') || x.endsWith('f2.md')).length, 2);
  // 按总大小
  const r2 = pruneInbox({ inboxDir, trashDir, maxFiles: 100, maxBytes: 15, now });
  assert.equal(r2.moved.length, 2);
});

await test('工具说明：大白话，两人共用同一份', () => {
  assert.equal(READ_FILE_TOOL.name, 'qq_read_file');
  assert.equal(GROUP_FILES_TOOL.name, 'qq_group_files');

  for (const t of [READ_FILE_TOOL.description, GROUP_FILES_TOOL.description]) assert.doesNotMatch(t, /控制台|花费|额度|token|运维|桥接/i);

  assert.equal(inboxDirOf({ dir: path.join('a', '脑子') }), path.join('a', '脑子', '收件'));
});

// ── 两边接线（读源码检查）──────────────────────────────────────────────────
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
await test('小鲸鱼桥接：两个接口、令牌 / 白名单 / 开关、文件段带名字和提示', () => {
  const b = src('src/bridge.js');
  assert.match(b, /import \{ createQqFiles, inboxDirOf, fileSegLabel \} from '\.\/qq-files\.js'/);
  assert.match(b, /case 'file': out\.push\(fileSegLabel\(d\)\)/);
  assert.match(b, /url\.pathname === '\/api\/socialV2\/read-file'/);
  assert.match(b, /url\.pathname === '\/api\/socialV2\/group-files'/);
  const route = b.slice(b.indexOf("url.pathname === '/api/socialV2/read-file')"), b.indexOf("url.pathname === '/api/socialV2/message-detail'"));

  for (const must of ['agentTokenOk(key, agentToken)', 'v2SessionAllowed(key)', "v2ToolEnabled('readFile')", 'expect: { kind, id }', 'whaleFiles.listGroupFiles', 'whaleFiles.readFile']) assert.ok(route.includes(must), must);

  assert.ok(route.indexOf('if (!agentToken)') < route.indexOf('whaleFiles.'), '没令牌先拒');
  assert.match(b, /inboxDir: inboxDirOf\(WHALE_BRAIN\)/);
  assert.match(b, /readFile: 'qq_read_file \/ qq_group_files'/);
});

await test('小鲸鱼 MCP：qq_read_file / qq_group_files 经桥接，带令牌', () => {
  const m = src('src/mcp-snowluma-safe.js');
  assert.match(m, /server\.tool\(\s*READ_FILE_TOOL\.name/);
  assert.match(m, /server\.tool\(\s*GROUP_FILES_TOOL\.name/);
  assert.match(m, /agentApi\('\/api\/socialV2\/read-file'/);
  assert.match(m, /agentApi\(`\/api\/socialV2\/group-files\?/);
  assert.equal((m.match(/'x-agent-token': token/g) || []).length >= 2, true);
});

await test('姐姐 MCP：同名工具、where / 消息号、收件夹在 sister/home/脑子/收件', () => {
  const s = src('sister/qq-mcp.mjs');
  assert.match(s, /server\.tool\(READ_FILE_TOOL\.name/);
  assert.match(s, /server\.tool\(GROUP_FILES_TOOL\.name/);
  assert.match(s, /inboxDir: inboxDirOf\(SISTER_BRAIN\)/);
  assert.match(s, /case 'file': return fileSegLabel\(d\)/);
  assert.match(s, /where: z\.string\(\)\.describe\('哪个群/);
  assert.match(s, /String\(messageId\)\.replace\(\/\^#\/, ''\)/);
  const brains = src('src/brains.js');
  assert.match(brains, /brain: 'sister\/home\/脑子'/);
});

await test('姐姐消息渲染：文件段写名字、大小、提示', () => {
  const t = eventText({ message: [{ type: 'text', data: { text: '大纲在这 ' } }, { type: 'file', data: { name: '大纲.md', file_size: 2048, file_id: '/x' } }] });
  assert.equal(t, '大纲在这 [文件：大纲.md 2.0KB，可以用 qq_read_file 打开]');
});

await test('收件夹不进记忆索引、脑子快照、私人备份；工具不被挡', () => {
  assert.match(src('brain/index.py'), /SKIP_TOP_DIRS = \{[^}]*"收件"[^}]*\}/);
  const bk = src('scripts/backup-her.mjs');
  assert.match(bk, /copy\(W\.dir, '小鲸鱼\/脑子', \{ filter: notInbox\(W\) \}\)/);
  assert.match(bk, /copy\(S\.dir, '姐姐\/脑子', \{ filter: notInbox\(S\) \}\)/);
  assert.doesNotMatch(src('src/brain-guard.js').match(/BRAIN_SCAN_DIRS = [^\n]*/)[0], /收件/);
  const restrict = src('plugins/qq-agent-presets/qq-tool-restrict.mjs');
  assert.match(restrict, /'mcp__snowluma__',/);
  assert.doesNotMatch(restrict, /qq_read_file|qq_group_files/);
  assert.match(src('sister/sister.mjs'), /'--allowedTools', 'WebSearch', 'WebFetch', 'mcp__sister-qq'/);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} 通过，${failed.length} 失败${failed.length > 0 ? `：${failed.join('、')}` : ''}`);
process.exit(failed.length > 0 ? 1 : 0);
