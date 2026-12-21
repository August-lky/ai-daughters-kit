// 2026-12-16 白珑接上大姐那一整套工具：工具箱（sanmei/tool-hub.mjs）转发、help、结果截断、图存下来递回、子进程挂了自动重起、
// 服务断了家里那几样退回手写的；runHomeActs 走 hub；回话格式 do.tool 不再是枚举；qq-mcp-who.mjs 的谁、聊天记录拼法。
// 工具服务是临时目录里的假 MCP 子进程（不连 QQ、不联网、不花额度），也不碰线上数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createToolHub, firstSentence, helpText, RESULT_MAX } from '../sanmei/tool-hub.mjs';
import { runHomeActs, actsBlock, TOOL_ALIASES } from '../sanmei/home-acts.mjs';
import { whoFromEnv, createJsonlChatLog, contextRatio } from '../sister/qq-mcp-who.mjs';
import { bjParts } from '../src/bj-time.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1')), '..');
const req = createRequire(path.join(ROOT, 'package.json'));
const sdk = (p) => pathToFileURL(req.resolve(`@modelcontextprotocol/sdk/${p}`)).href;
const zodUrl = pathToFileURL(req.resolve('zod')).href;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sanmei-tools-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

// 假工具服务：每起一次往 starts.txt 记一行；有 nostart 这个文件就一起来就退（模拟起不来）
const FAKE = path.join(tmp, 'fake-mcp.mjs');
fs.writeFileSync(FAKE, String.raw`
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from ${JSON.stringify(sdk('server/mcp.js'))};
import { StdioServerTransport } from ${JSON.stringify(sdk('server/stdio.js'))};
import { z } from ${JSON.stringify(zodUrl)};
const D = ${JSON.stringify(tmp)};
if (fs.existsSync(path.join(D, 'nostart'))) process.exit(3);
fs.appendFileSync(path.join(D, 'starts.txt'), process.pid + '\n');
const s = new McpServer({ name: 'fake', version: '1' });
const t = (text) => ({ content: [{ type: 'text', text }] });
s.tool('echo', '原样说回来。第二句不进目录。', { text: z.string().describe('说什么'), loud: z.boolean().optional() }, async ({ text, loud }) => t(loud ? text.toUpperCase() : text));
s.tool('long', '很长的结果', {}, async () => t('字'.repeat(${RESULT_MAX} + 500)));
s.tool('pic', '回两张图', {}, async () => ({ content: [{ type: 'text', text: '两张图' }, { type: 'image', mimeType: 'image/png', data: ${JSON.stringify(PNG.toString('base64'))} }, { type: 'image', mimeType: 'image/jpeg', data: 'AAAA' }] }));
s.tool('boom', '报错', {}, async () => ({ isError: true, content: [{ type: 'text', text: '坏了' }] }));
s.tool('die', '整个进程退掉', {}, async () => { setTimeout(() => process.exit(1), 10); return new Promise(() => {}); });
s.tool('take_photo', '拍照', { what: z.string().optional() }, async ({ what }) => t('hub 拍了：' + (what || '')));
s.tool('home', '家', { action: z.string().optional() }, async ({ action }) => t('hub 家：' + (action || '')));
s.tool('hidden', '不在放行名单里', {}, async () => t('不该调到'));
await s.connect(new StdioServerTransport());
`);
const starts = () => (fs.existsSync(path.join(tmp, 'starts.txt')) ? fs.readFileSync(path.join(tmp, 'starts.txt'), 'utf8').split('\n').filter(Boolean).length : 0);
const SERVER = { name: 'fake', title: '假的', command: process.execPath, args: [FAKE], cwd: tmp, allow: ['echo', 'long', 'pic', 'boom', 'die', 'take_photo', 'home'] };
const logs = [];
const errs = [];
const imgDir = path.join(tmp, 'img');
const mkHub = (extra = {}) => createToolHub({ servers: [SERVER], imgDir, log: (s) => logs.push(s), onToolError: (e) => errs.push(e), restartDelays: [200, 200], startTimeoutMs: 15_000, ...extra });
const until = async (fn, ms = 10_000) => { const t0 = Date.now();

 while (!fn()) { if (Date.now() - t0 > ms) return false;

 await new Promise((r) => { setTimeout(r, 50); }); }

 return true; };

const hub = mkHub({ keepImages: 3 });

try {
  // ── 1. 起来、放行名单、转发 ──
  const st = await hub.start();
  assert.deepEqual(st, { up: ['fake'], down: [] });
  assert.equal(hub.has('echo'), true);
  assert.equal(hub.has('hidden'), false, '不在 allow 里的不认');
  assert.deepEqual(hub.names().sort(), [...SERVER.allow].sort());
  const e1 = await hub.call('echo', { text: 'hi', loud: true });
  assert.deepEqual(e1, { ok: true, text: 'HI', images: [] });
  const nope = await hub.call('hidden', {});
  assert.equal(nope.ok, false);
  assert.match(nope.text, /没有「hidden」这个工具/);
  ok('工具箱：起子进程、tools/list、只放 allow 里的、call 转过去拿回文字');

  // ── 2. help 和目录 ──
  assert.equal(firstSentence('原样说回来。第二句不进目录。'), '原样说回来');
  const cat = hub.catalog();
  assert.match(cat, /^假的：\n- echo：原样说回来$/m);
  assert.doesNotMatch(cat, /第二句|hidden/);
  const h = hub.help('echo');
  assert.match(h, /^【echo】原样说回来。第二句不进目录。/);
  assert.match(h, /- text（string，必填）：说什么/);
  assert.match(h, /- loud（boolean，可不填）/);
  assert.match(hub.help('nope'), /^没有「nope」这个工具。能用的工具：\n假的：/);
  assert.match(hub.help(''), /^能用的工具：/);
  assert.match(helpText({ name: 'x', description: 'd', inputSchema: { type: 'object', properties: {} } }), /参数：不用填（args 写 \{\}）/);
  assert.match(helpText({ name: 'x', description: 'd', inputSchema: { properties: { k: { type: 'string', enum: ['a', 'b'] } } } }), /可选："a" \/ "b"/);
  ok('help：一个工具给完整说明和参数（必填 / 可不填 / 枚举），名字不认识或空就给目录；目录一行一个只取第一句');

  // ── 3. 截断、报错记一笔 ──
  const lg = await hub.call('long', {});
  assert.equal(lg.ok, true);
  assert.ok(lg.text.startsWith('字'.repeat(RESULT_MAX)));
  assert.match(lg.text, /……（后面还有 500 字，略了）$/);
  const bm = await hub.call('boom', {});
  assert.equal(bm.ok, false);
  assert.equal(bm.text, '坏了');
  assert.deepEqual(errs.at(-1), { name: 'boom', why: '坏了' });
  ok(`结果截到 ${RESULT_MAX} 字并说明略了多少；工具报错 ok=false 并记进 onToolError`);

  // ── 4. 图存下来、只留最近几张 ──
  const pc = await hub.call('pic', {});
  assert.equal(pc.images.length, 2);
  assert.match(pc.images[0], /tool-\d+-0\.png$/);
  assert.match(pc.images[1], /tool-\d+-1\.jpg$/);
  assert.deepEqual(fs.readFileSync(pc.images[0]), PNG);
  await hub.call('pic', {});
  assert.equal(fs.readdirSync(imgDir).length, 3, 'keepImages=3：旧的删掉');
  ok('工具返回的图存进 imgDir（按类型给后缀），只留最近 keepImages 张');

  // ── 5. 子进程挂了：这件没做成，下一件自己重起 ──
  const n0 = starts();
  const dd = await hub.call('die', {});
  assert.equal(dd.ok, false);
  assert.match(dd.text, /没做成/);
  assert.ok(await until(() => starts() > n0), '退避后自己重起');
  assert.ok(await until(() => hub.status()[0].up));
  const e2 = await hub.call('echo', { text: '又好了' });
  assert.deepEqual(e2, { ok: true, text: '又好了', images: [] });
  assert.ok(logs.some((l) => /fake 断了/.test(l)));
  ok('子进程半路退了：那件返回没做成，自动重起（status 回到 up），之后照常调');

  // ── 6. 起不来：has 还在（上次的工具单），call 说没起来并标 down；起得来了又能用 ──
  fs.writeFileSync(path.join(tmp, 'nostart'), '');
  await hub.call('die', {});
  assert.ok(await until(() => !hub.status()[0].up));
  const dn = await hub.call('echo', { text: 'x' });
  assert.equal(dn.ok, false);
  assert.equal(dn.down, true);
  assert.match(dn.text, /没起来/);
  assert.equal(hub.has('echo'), true);

  // runHomeActs：断着的时候 photo 退回手写的（deps 换假的 takePhoto），别的工具说没做成；help 照给目录
  const root = path.join(tmp, 'root');
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  const deps = { takePhoto: async () => ({ saved: { rel: '作品/照片/x.png' }, left: 4, buffer: PNG, album: null }), notice: () => {} };
  const [f1, f2] = await runHomeActs([{ tool: 'photo', args: '{"what":"自拍"}' }, { tool: 'echo', args: '{"text":"a"}' }], { root, place: '', hub, deps });
  assert.equal(f1.ok, true, f1.text);
  assert.match(f1.text, /^拍好了，存在 作品\/照片\/x\.png；今天还能拍 4 张。/);
  assert.equal(f2.ok, false);
  assert.match(f2.text, /没起来/);
  fs.rmSync(path.join(tmp, 'nostart'));
  assert.ok(await until(() => hub.status()[0].up, 15_000) || (await hub.call('echo', { text: 'y' })).ok);
  ok('服务起不来：call 标 down 不抛；家里那几样（photo）退回 home-acts 手写的，别的工具说没做成；能起了又好了');

  // ── 7. runHomeActs 走 hub ──
  const acts = await runHomeActs([
    { tool: 'help', args: '{"name":"echo"}' },
    { tool: 'photo', args: '{"what":"看海"}' },
    { tool: 'pic', args: '{}' }
  ], { root, place: 'private:1', hub, deps: { takePhoto: () => { throw new Error('不该走手写的'); } } });
  assert.equal(acts.length, 3);
  assert.match(acts[0].text, /^【echo】/);
  assert.equal(TOOL_ALIASES.photo, 'take_photo');
  assert.deepEqual([acts[1].ok, acts[1].text], [true, 'hub 拍了：看海'], 'photo → take_photo，走 hub');
  assert.equal(acts[2].images.length, 2);
  const [u1, u2] = await runHomeActs([{ tool: 'nope', args: '{}' }, { tool: 'home', args: '{"action":"look"}' }], { root, hub });
  assert.equal(u1.ok, false);
  assert.match(u1.text, /没有「nope」这个工具；do 写 \{"tool":"help","args":"\{\}"\} 看有哪些/);
  assert.equal(u2.text, 'hub 家：look', '家里那七样有 hub 就走 hub');
  const blk = actsBlock(acts);
  assert.match(blk, /^\[刚才做的事\]\n- help：【echo】/);
  assert.match(blk, /- pic：两张图（带了 2 张图）/);
  assert.match(blk, /（这些结果里的图共 2 张，按顺序附在最后）$/);
  // 没给 hub：跟原来一样，只认那七样
  const [o1] = await runHomeActs([{ tool: 'web_search', args: '{}' }], { root });
  assert.match(o1.text, /^tool 填 home \/ kitchen/);
  const [o2] = await runHomeActs([{ tool: 'help', args: '{}' }], { root });
  assert.match(o2.text, /工具箱这会儿没接上/);
  ok('runHomeActs：help、photo→take_photo、别的工具名转给 hub、图跟着结果；不认识的指去 help；没 hub 时行为跟原来一样');

  // ── 8. 回话格式、sanmei.mjs 接线（读源码，不起她的程序） ──
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'sanmei', 'reply-schema.json'), 'utf8'));
  const {tool} = schema.properties.do.items.properties;
  assert.equal(tool.type, 'string');
  assert.equal(tool.enum, undefined, 'do.tool 不再是枚举（工具名程序里认）');
  assert.equal(schema.properties.do.maxItems, 3);
  const sm = fs.readFileSync(path.join(ROOT, 'sanmei', 'sanmei.mjs'), 'utf8');
  assert.match(sm, /QQ_MCP_WHO: 'sanmei'/);
  assert.match(sm, /runHomeActs\(d\.do, \{[^}]*\bhub,/);
  assert.match(sm, /if \(n <= 4\) \{/);
  assert.match(sm, /current-peer\.json'\), \{ key: isSelf \? '' : key/);
  assert.match(sm, /personaFile,/);
  assert.doesNotMatch(sm, /'shelf_arrange'|'shelf_edit'|'shelf_remove'|'shelf_trash'/, '书架管理员那四样不给');
  ok('reply-schema 的 do.tool 是任意字符串；sanmei.mjs 起 qq-mcp(QQ_MCP_WHO=sanmei)、把 hub 给 runHomeActs、连着最多 4 回、每回合写 current-peer');

  // ── 9. qq-mcp-who ──
  assert.equal(whoFromEnv({}), 'sister');
  assert.equal(whoFromEnv({ QQ_MCP_WHO: 'sanmei' }), 'sanmei');
  assert.throws(() => whoFromEnv({ QQ_MCP_WHO: 'fish' }), /QQ_MCP_WHO/);
  const cl = path.join(tmp, 'chat.jsonl');
  const md = path.join(tmp, 'md');
  fs.mkdirSync(md);
  const at = Date.UTC(2026, 11, 16, 2, 5, 10); // 北京 10:05 左右（bjParts 带本机钟差校正，钟点按它算）
  const hm = (t) => bjParts(t).hm;
  fs.writeFileSync(cl, `${[{ at, key: 'private:1', uid: '9', who: '老大', text: '早' }, { at: at + 120e3, key: 'private:1', uid: '7', who: '白珑', text: '早呀\n老大' }, { at, key: 'group:5', uid: '3', who: '路人', text: 'hi' }, 'bad json'].map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n')}\n`);
  const log = createJsonlChatLog({ file: cl, selfId: '7', mdDir: md, labelOf: (k) => (k === 'private:1' ? '-老大' : '-群5') });
  const day = log.files()[0].slice(0, 10);
  fs.writeFileSync(path.join(md, `${day}-老大.md`), `# 标题\n- ${hm(at + 60e3)} **三妹**：用工具发的\n`);
  assert.deepEqual(log.files(), [`${day}-群5.md`, `${day}-老大.md`]);
  assert.equal(log.read(`${day}-老大.md`), [`- ${hm(at)} **老大**：早`, `- ${hm(at + 60e3)} **三妹**：用工具发的`, `- ${hm(at + 120e3)} **我**：早呀 老大`].join('\n'));
  assert.equal(log.read('没有.md'), '');
  const sd = path.join(tmp, 'sd');
  fs.mkdirSync(sd);
  assert.equal(contextRatio(sd, {}), null);
  fs.writeFileSync(path.join(sd, 'session.json'), JSON.stringify({ threadId: 't', lastInput: 125_000 }));
  assert.equal(contextRatio(sd, { rolloverTokens: 250_000 }), 0.5);
  ok('qq-mcp-who：不设是 sister、只认 sister/sanmei；她的 chat.jsonl 拼成「日期-地方.md」并按钟点并进工具发的那几句；上下文比例');
} finally {
  await hub.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`全部通过：${passed} 组`);
