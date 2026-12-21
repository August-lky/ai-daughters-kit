// 姐姐的收藏表情（src/own-stickers.js + sister/qq-mcp.mjs 的五件工具，2026-10-31 主人：跟妹妹一样）自检。
// 全部用假的 OneBot call 和临时目录，不连 QQ、不碰她真的表情库；下载用假的 fetchBuffer，
// 「内网 / 坏地址被拒」那几条用真的 safeFetchBuffer（这些地址在发请求之前就被拦下，不联网）。
// 覆盖：列表（同步合并、搜索、拉不到用本地、坏库不被盖）、发送（引用段、记用过几次、找不到）、收藏（备注、上限按分钟 / 小时 / 天、失败退回名额、
//       非图片 / 太大 / 像素过大被拒）、存图（url / base64、坏 URL、太大、内网地址、两个都填 / 都不填）、看图（动图交给看图处理、取不下来说人话），
//       以及 qq-mcp 真起一个进程只列工具：五件都在、跟小鲸鱼同名、说明干净、只调不碰 QQ 的失败路径。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createOwnStickers, OWN_STICKER_LIMITS, STICKER_MAX_BYTES, resolveLimits, parseMessageId, plainFetchError, decodeBase64Image, checkStickerImage, bjDay
} from '../src/own-stickers.js';
// 2026-11-06：这里的时间都是「没有偏差」的假钟；own-stickers 现在默认读活的 state/clock-skew.json 扣偏差，测试里钉成 0。
process.env.BJ_TIME_SKEW_MS = '0';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sister-stickers-'));
let seq = 0;

// 小图：1×1 PNG、GIF 头；以及一个宣称 10000×10000 的 PNG（像素炸弹）
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.from([1, 0, 1, 0, 0, 0, 0]), Buffer.from([0x3b])]);
const HUGE_PNG = Buffer.from(PNG); HUGE_PNG.writeUInt32BE(10000, 16); HUGE_PNG.writeUInt32BE(10000, 20);
const NOT_IMAGE = Buffer.from('<html>not an image</html>');

const FACES = [
  { emoji_id: 'e1', resId: 'e1', url: 'https://cdn.example/e1.png', md5: 'aa11', desc: '摸摸头' },
  { emoji_id: 'e2', resId: 'e2', url: 'https://cdn.example/e2.gif', md5: 'bb22', desc: '' },
  { emoji_id: 'e3', resId: 'e3', url: 'https://cdn.example/e3.png', md5: 'cc33', desc: '狗头保命' }
];

/** 假的 OneBot：记下每次调用；faces 是 QQ 上的收藏；fail 里写哪些动作要失败。 */
function fakeBot({ faces = FACES, fail = {} } = {}) {
  const calls = [];
  const state = { faces: faces.map((f) => ({ ...f })), nextId: 100 };
  const call = async (action, params = {}) => {
    calls.push({ action, params });
    if (fail[action]) throw new Error(`${action} 失败：${fail[action]}`);
    switch (action) {
      case 'fetch_custom_face_detail': return state.faces.slice(0, params.count);
      case 'add_custom_face': {
        assert.match(String(params.file), /^base64:\/\//, '只给协议端 base64，不给外面的地址');
        const id = `n${state.nextId++}`;
        state.faces.push({ emoji_id: id, resId: id, url: `https://cdn.example/${id}.png`, md5: id.toUpperCase(), desc: '' });
        return { emoji_id: id };
      }
      case 'modify_custom_face': { const f = state.faces.find((x) => x.emoji_id === params.emoji_id); if (f) f.desc = params.desc; return null; }
      case 'send_group_msg': case 'send_private_msg': return { message_id: 4242 };
      default: throw new Error(`没想到会调 ${action}`);
    }
  };
  return { call, calls, state, count: (a) => calls.filter((c) => c.action === a).length };
}
/** 假的下载：按地址给字节；没登记的地址当 404。 */
function fakeFetch(map = {}) {
  const got = [];
  const fn = async (url, max) => {
    got.push(url);
    const v = map[url];
    if (v instanceof Error) throw v;
    if (!v) throw new Error('图片抓取失败：HTTP 404');
    if (v.length > max) { const e = new Error(`图片超过大小限制（${max} 字节）`); e.code = 'TOO_LARGE'; throw e; }
    return { url, statusCode: 200, buffer: v };
  };
  fn.got = got;
  return fn;
}
function setup({ bot = fakeBot(), fetchMap = { 'https://cdn.example/e1.png': PNG, 'https://cdn.example/e2.gif': GIF, 'https://cdn.example/e3.png': PNG }, fetchBuffer, clock = { t: Date.UTC(2026, 9, 31, 2, 0, 0) }, limits, view, shrink } = {}) {
  seq += 1;
  const dir = path.join(TMP, `s${seq}`);
  const file = path.join(dir, 'stickers.json'), quotaFile = path.join(dir, 'sticker-collect.json');
  const fb = fetchBuffer || fakeFetch(fetchMap);
  const s = createOwnStickers({ call: bot.call, file, quotaFile, fetchBuffer: fb, now: () => clock.t, limits, ...(view ? { view } : {}), ...(shrink ? { shrink } : {}) });
  return { s, bot, fb, file, quotaFile, clock, dir };
}
const rejects = async (p, re, msg) => { await assert.rejects(p, (e) => { assert.match(String(e?.message), re, msg); return true; }); };

// ── 1. 小工具 ────────────────────────────────────────────────────────────────
{
  assert.deepEqual(resolveLimits({}), OWN_STICKER_LIMITS);
  assert.deepEqual(resolveLimits({ perDay: 999, perHour: 5, perMinute: 'x' }), { perMinute: 2, perHour: 5, perDay: 20 }, '配置只能往紧里调');
  // 比小鲸鱼（每分钟 5、每小时 10）同样或更紧，而且有每天的上限
  for (const f of ['config.example.json', 'config.json']) {
    const whale = JSON.parse(read(f)).socialV2?.sticker?.collect || {};
    assert.ok(OWN_STICKER_LIMITS.perMinute <= (whale.maxPerMinute || 5) && OWN_STICKER_LIMITS.perHour <= (whale.maxPerHour || 10) && OWN_STICKER_LIMITS.perDay > 0, f);
  }
  assert.equal(parseMessageId('#123'), 123);
  assert.equal(parseMessageId(' 456 '), 456);
  assert.equal(parseMessageId('-913505738'), -913505738, 'QQ 消息号可以是负数');
  assert.equal(parseMessageId('#-913505738'), -913505738);
  assert.equal(parseMessageId('0'), null);
  assert.equal(parseMessageId('--5'), null);
  assert.equal(parseMessageId('abc'), null);
  assert.equal(parseMessageId('12; drop'), null);
  assert.equal(bjDay(Date.UTC(2026, 9, 30, 16, 0, 0)), '2026-10-31', '北京时间零点换天');
  assert.equal(checkStickerImage(PNG), null);
  assert.match(checkStickerImage(NOT_IMAGE), /不是图片/);
  assert.match(checkStickerImage(HUGE_PNG), /尺寸太大/);
  assert.match(checkStickerImage(Buffer.concat([PNG, Buffer.alloc(STICKER_MAX_BYTES)])), /太大了.*最大 20MB/);
  assert.match(plainFetchError(new Error('禁止访问内网/本机地址')), /内网或本机/);
  assert.match(plainFetchError(new Error('图片抓取失败：HTTP 403')), /对方回了 403/);
  assert.match(plainFetchError(new Error('操作超时(20000ms)：x')), /超时/);
  assert.deepEqual(decodeBase64Image(`data:image/png;base64,${PNG.toString('base64')}`), PNG, '带 data: 前缀也认');
  assert.throws(() => decodeBase64Image('不是base64!!'), /不该有的字符/);
  assert.throws(() => decodeBase64Image('A'.repeat(Math.ceil(STICKER_MAX_BYTES * 4 / 3) + 100)), /太大了/);
  ok('小工具：上限只能更紧（每分钟 2 / 每小时 10 / 每天 20，跟小鲸鱼一样或更紧）、消息号、北京时间换天、图片关卡、报错说人话、base64 解码');
}

// ── 2. 列表 ──────────────────────────────────────────────────────────────────
{
  const { s, bot, file, clock } = setup();
  const r = await s.list({});
  assert.equal(r.total, 3);
  assert.deepEqual(r.stickers.map((x) => x.id), ['e1', 'e2', 'e3']);
  assert.deepEqual(bot.calls[0], { action: 'fetch_custom_face_detail', params: { count: 100 } });
  assert.ok(fs.existsSync(file), '同步后存进她自己的本地库');
  const q = await s.list({ query: '狗头' });
  assert.equal(q.matched, 1);
  assert.equal(q.stickers[0].id, 'e3');
  assert.equal(bot.count('fetch_custom_face_detail'), 1, '一分钟内不重复同步');
  await s.list({ refresh: true });
  assert.equal(bot.count('fetch_custom_face_detail'), 2, 'refresh 马上同步');
  clock.t += 61e3;
  await s.list({});
  assert.equal(bot.count('fetch_custom_face_detail'), 3, '过了一分钟再同步');
  // 本地笔记不被 QQ 同步盖掉
  const local = JSON.parse(fs.readFileSync(file, 'utf8'));
  local.find((e) => e.id === 'e2').localNote = '委屈巴巴';
  fs.writeFileSync(file, JSON.stringify(local));
  const r2 = await s.list({ refresh: true, query: '委屈' });
  assert.equal(r2.stickers[0]?.id, 'e2', '按她记的笔记也能搜到');
  ok('列表：同步 fetch_custom_face_detail(count=100) 并落盘、搜备注 / 笔记、一分钟缓存、refresh 立刻同步、本地笔记保留');
}
{
  // 拉不到就用本地的；QQ 返回的不是数组不清空本地
  const bot = fakeBot({ fail: { fetch_custom_face_detail: '超时' } });
  const { s, file } = setup({ bot });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([{ id: 'old', url: 'https://cdn.example/e1.png', desc: '老的', source: 'qq' }]));
  assert.equal((await s.list({})).stickers[0].id, 'old');
  const bot2 = fakeBot();
  bot2.call = async (a) => { bot2.calls.push({ action: a }); return a === 'fetch_custom_face_detail' ? null : {}; };
  const t2 = setup({ bot: bot2 });
  fs.mkdirSync(path.dirname(t2.file), { recursive: true });
  fs.writeFileSync(t2.file, JSON.stringify([{ id: 'keep', url: 'x', desc: '留着', source: 'qq' }]));
  assert.equal((await t2.s.list({})).total, 1, '返回 null 不当成全删');
  // 本地库坏了：不拿空库盖掉
  const t3 = setup();
  fs.mkdirSync(path.dirname(t3.file), { recursive: true });
  fs.writeFileSync(t3.file, '{坏的');
  await t3.s.list({});
  assert.equal(fs.readFileSync(t3.file, 'utf8'), '{坏的', '坏库只读不写');
  ok('列表：同步失败用本地、拿到的不是数组不清空、本地库坏了不被覆盖');
}

// ── 3. 发送 ──────────────────────────────────────────────────────────────────
{
  const { s, bot, fb, file } = setup();
  const sent = [];
  const send = async (msg) => { sent.push(msg); return bot.call('send_group_msg', { group_id: 1, message: msg }); };
  const r = await s.send('摸摸头', { send, reply: [{ type: 'reply', data: { id: '77' } }], context: 'group:1' });
  assert.equal(r.label, '摸摸头');
  assert.equal(r.result.message_id, 4242);
  assert.equal(sent[0][0].type, 'reply');
  assert.equal(sent[0][1].type, 'image');
  assert.equal(sent[0][1].data.file, `base64://${PNG.toString('base64')}`, '发的是取下来的字节，不是外链');
  assert.deepEqual(fb.got, ['https://cdn.example/e1.png']);
  await s.send('e3', { send });
  await s.send('CC33', { send }); // md5 大小写不敏感
  const lib = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(lib.find((e) => e.id === 'e1').useCount, 1);
  assert.equal(lib.find((e) => e.id === 'e3').useCount, 2, '记用过几次');
  await rejects(s.send('不存在的表情', { send }), /找不到「不存在的表情」/);
  // 找不到时强制同步一次：QQ 上刚多了一张，也能发
  bot.state.faces.push({ emoji_id: 'late', resId: 'late', url: 'https://cdn.example/e1.png', desc: '刚收的' });
  assert.equal((await s.send('刚收的', { send })).entry.id, 'late');
  // 图取不下来：说人话，不发
  const before = sent.length;
  bot.state.faces.push({ emoji_id: 'gone', resId: 'gone', url: 'https://cdn.example/404.png', desc: '没了' });
  await rejects(s.send('没了', { send }), /打不开（对方回了 404）/);
  assert.equal(sent.length, before, '取不下来就不发');
  ok('发送：备注 / id / md5 都能发、带引用段、发的是字节、记用过几次、找不到会再同步一次、取不下来说人话不发');
}

// ── 4. 收藏（含每日上限） ────────────────────────────────────────────────────
{
  const { s, bot, clock, quotaFile } = setup();
  const r = await s.saveToFaces(async () => PNG, '  好图，收了\n这是第二行写很长很长很长很长很长很长  ');
  assert.equal(r.emojiId, 'n100');
  assert.equal(r.remark.length <= 20, true, '备注最多 20 字');
  assert.ok(!/\n/.test(r.remark), '备注压成一行');
  assert.equal(r.remarkSaved, true);
  assert.equal(r.entry?.id, 'n100', '收完马上同步，列表里就有');
  assert.deepEqual(bot.calls.filter((c) => c.action === 'modify_custom_face')[0].params, { emoji_id: 'n100', desc: r.remark });
  // 不写备注就不调 modify
  await s.saveToFaces(async () => GIF);
  assert.equal(bot.count('modify_custom_face'), 1);
  // 每分钟 2 张
  await rejects(s.saveToFaces(async () => PNG), /收得太快了/);
  assert.equal(bot.count('add_custom_face'), 2, '超了不调 add_custom_face');
  // 每小时 10 张
  for (let i = 0; i < 8; i += 1) { clock.t += 61e3; await s.saveToFaces(async () => PNG); }
  clock.t += 61e3;
  await rejects(s.saveToFaces(async () => PNG), /这一小时已经收了 10 张/);
  // 每天 20 张（北京时间）
  for (let i = 0; i < 10; i += 1) { clock.t += 3601e3; await s.saveToFaces(async () => PNG); }
  assert.equal(s.quota().today, 20);
  clock.t += 3601e3;
  await rejects(s.saveToFaces(async () => PNG), /到今天的上限（20 张）了，明天再收/);
  // 换天（北京时间零点）就又能收
  const nextDay = Date.UTC(2026, 10, 1, 16, 0, 1); // 11-02 00:00:01 北京
  clock.t = nextDay;
  await s.saveToFaces(async () => PNG);
  assert.equal(s.quota().today, 1);
  assert.ok(JSON.parse(fs.readFileSync(quotaFile, 'utf8')).times.every((t) => clock.t - t < 2 * 86400e3), '只留两天内的记录');
  ok('收藏：add_custom_face(base64) + modify_custom_face 备注（≤20 字、一行）、收完即同步、每分钟 2 / 每小时 10 / 每天 20 上限、北京时间换天');
}
{
  // 2026-11-10 大 GIF：9MB 的能直接存；QQ 不收就压小重试，压小的那张进收藏；压不了说人话
  {
    const big = Buffer.concat([GIF, Buffer.alloc(9 * 1024 * 1024)]), small = Buffer.concat([GIF, Buffer.alloc(1024)]);
    const sizes = [];
    const accepts = { call: async (a, p) => { if (a === 'add_custom_face') { sizes.push(p.file.length); return { emoji_id: 'big1' }; } return a === 'fetch_custom_face_detail' ? [] : {}; } };
    await setup({ bot: accepts }).s.saveToFaces(async () => big);
    assert.equal(sizes.length, 1, '9MB 的 GIF 直接存，不压');
    let tries = 0;
    const picky = { call: async (a, p) => { if (a === 'add_custom_face') { tries += 1; if (p.file.length > 1e6) throw new Error('too big'); return { emoji_id: 'small1' }; } return a === 'fetch_custom_face_detail' ? [] : {}; } };
    const done = await setup({ bot: picky, shrink: async () => ({ buffer: small }) }).s.saveToFaces(async () => big);
    assert.equal(done.emojiId, 'small1');
    assert.equal(tries, 2, 'QQ 不收：压小再试一次');
    const nope = setup({ bot: picky, shrink: async () => null }).s;
    await rejects(nope.saveToFaces(async () => big), /QQ 那边没收下这张/);
    assert.equal(nope.quota().today, 0, '压不了：名额退回');
  }
  // 失败退回名额；非图片 / 太大 / 像素过大不调 add_custom_face；备注写失败不算收藏失败
  const bot = fakeBot({ fail: { add_custom_face: 'retcode 1200' } });
  const { s } = setup({ bot });
  await rejects(s.saveToFaces(async () => PNG), /QQ 那边没收下这张/);
  assert.equal(s.quota().today, 0, 'QQ 没收下：名额退回');
  await rejects(s.saveToFaces(async () => NOT_IMAGE), /不是图片/);
  await rejects(s.saveToFaces(async () => Buffer.concat([PNG, Buffer.alloc(STICKER_MAX_BYTES)])), /太大了/);
  await rejects(s.saveToFaces(async () => HUGE_PNG), /尺寸太大/);
  await rejects(s.saveToFaces(async () => { throw new Error('那张图取不下来，过一会儿再试'); }), /取不下来/);
  assert.equal(s.quota().today, 0, '都退回了');
  assert.equal(bot.count('add_custom_face'), 1, '只有那张合格的图才问了 QQ');
  const bot2 = fakeBot({ fail: { modify_custom_face: 'x' } });
  const t2 = setup({ bot: bot2 });
  const r = await t2.s.saveToFaces(async () => PNG, '好图');
  assert.equal(r.remarkSaved, false);
  assert.equal(t2.s.quota().today, 1, '备注没写上也算收藏成功');
  // add_custom_face 没给编号
  const bot3 = fakeBot();
  const orig = bot3.call;
  bot3.call = async (a, p) => (a === 'add_custom_face' ? (bot3.calls.push({ action: a }), {}) : orig(a, p));
  const t3 = setup({ bot: bot3 });
  await rejects(t3.s.saveToFaces(async () => PNG), /没给编号/);
  assert.equal(t3.s.quota().today, 0);
  ok('收藏：任何一步失败都退回名额；非图片 / 太大 / 像素炸弹不问 QQ；备注失败不影响收藏；没编号说人话');
}

// ── 5. 存图（url / base64） ──────────────────────────────────────────────────
{
  const fetchMap = { 'https://img.example/ok.png': PNG, 'https://img.example/page.html': NOT_IMAGE, 'https://img.example/big.gif': Buffer.concat([GIF, Buffer.alloc(STICKER_MAX_BYTES)]) };
  const { s, bot, fb, clock } = setup({ fetchMap: { ...fetchMap } });
  const r = await s.addFromSource({ url: 'https://img.example/ok.png' }, '网上的图');
  assert.equal(r.remark, '网上的图');
  assert.equal(bot.calls.find((c) => c.action === 'add_custom_face').params.file, `base64://${PNG.toString('base64')}`, '下好再给协议端 base64');
  assert.ok(fb.got.includes('https://img.example/ok.png'));
  clock.t += 61e3;
  await rejects(s.addFromSource({ url: 'https://img.example/big.gif' }), /太大了，收藏表情最大 20MB/);
  await rejects(s.addFromSource({ url: 'https://img.example/nothing.png' }), /对方回了 404/);
  const b64 = await s.addFromSource({ base64: `data:image/gif;base64,${GIF.toString('base64')}` });
  assert.ok(b64.emojiId);
  await rejects(s.addFromSource({ base64: NOT_IMAGE.toString('base64') }), /不是图片/);
  await rejects(s.addFromSource({}), /url 和 base64 填一个/);
  await rejects(s.addFromSource({ url: 'https://img.example/ok.png', base64: PNG.toString('base64') }), /url 和 base64 填一个/);
  await rejects(s.addFromSource({ base64: 'A'.repeat(32 * 1024 * 1024) }), /太大了/);
  assert.equal(s.quota().today, 2, '只有成功的两张占名额');
  ok('存图：url 下好再存、base64（带前缀也行）、太大 / 404 / 不是图片 / 两个都填或都不填 都说人话、失败不占名额');
}
{
  // 默认就是真的 safeFetchBuffer：内网 / 本机 / 坏地址在发请求之前就被拦下（不联网）
  seq += 1;
  const bot = fakeBot();
  const s = createOwnStickers({ call: bot.call, file: path.join(TMP, `real${seq}`, 'stickers.json'), quotaFile: path.join(TMP, `real${seq}`, 'q.json') });
  for (const u of ['http://127.0.0.1:3000/a.png', 'http://192.168.1.10/a.png', 'http://10.0.0.8/a.png', 'http://localhost/a.png', 'http://[::1]/a.png', 'http://169.254.169.254/latest']) {
    await rejects(s.addFromSource({ url: u }), /内网或本机/, `${u} 被拒`);
  }
  await rejects(s.addFromSource({ url: 'file:///C:/Windows/win.ini' }), /http:\/\/ 或 https:\/\//);
  await rejects(s.addFromSource({ url: 'ftp://example.com/a.png' }), /http:\/\/ 或 https:\/\//);
  await rejects(s.addFromSource({ url: '不是网址' }), /http:\/\/ 或 https:\/\//);
  await rejects(s.addFromSource({ url: 'https://user:pw@1.1.1.1/a.png' }), /账号密码/);
  assert.equal(bot.count('add_custom_face'), 0, '一张都没交给 QQ');
  assert.equal(s.quota().today, 0, '被拒的不占名额');
  ok('存图：默认走带内网防护的 safeFetchBuffer——本机 / 内网 / 链路本地 / localhost / file: / ftp: / 乱写 / 带账号密码 全被拒，不占名额');
}

// ── 6. 看图 ──────────────────────────────────────────────────────────────────
{
  const seen = [];
  const view = async (buf) => { seen.push(buf); return buf === GIF ? { ok: true, buffer: PNG, mimeType: 'image/png', kind: 'sheet', note: '（动图，抽了 6 帧）' } : { ok: true, buffer: buf, mimeType: 'image/png', kind: 'original', note: '' }; };
  const { s, bot } = setup({ view });
  const a = await s.look('摸摸头');
  assert.equal(a.entry.id, 'e1');
  assert.equal(a.image.mimeType, 'image/png');
  const g = await s.look('e2');
  assert.equal(g.image.kind, 'sheet', '动图交给看图处理（抽帧拼图）');
  assert.equal(seen[1], GIF);
  await rejects(s.look('没有这张'), /找不到/);
  bot.state.faces.push({ emoji_id: 'nourl', resId: 'nourl', url: '', desc: '没地址' });
  await rejects(s.look('没地址'), /没有能取的图片地址/);
  const t2 = setup({ view: async () => ({ ok: false, reason: '这张图尺寸太大了（9000×9000），看不了' }) });
  await rejects(t2.s.look('e1'), /尺寸太大了/);
  assert.equal(bot.count('add_custom_face'), 0, '看图不动收藏');
  ok('看图：按备注 / id 取原图交给看图处理（动图抽帧）、找不到 / 没地址 / 看不了都说人话、不动收藏');
}

// ── 7. 姐姐的工具：真起一个 qq-mcp 进程，只列工具、只调不碰 QQ 的失败路径 ────────────
{
  const child = spawn(process.execPath, [path.join(ROOT, 'sister', 'qq-mcp.mjs')], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  const waiters = new Map();
  child.stdout.setEncoding('utf8'); // 按字解码：工具列表长了以后，一个汉字可能被切在两块之间
  child.stdout.on('data', (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, nl); buf = buf.slice(nl + 1);
      try { const j = JSON.parse(l); waiters.get(j.id)?.(j); } catch { /* 不是 JSON */ }
    }
  });
  let id = 0;
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const n = ++id; const to = setTimeout(() => reject(new Error(`${method} 超时`)), 20000);
    waiters.set(n, (j) => { clearTimeout(to); resolve(j); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
  });
  const quotaLive = path.join(ROOT, 'sister', 'state', 'sticker-collect.json');
  const quotaBefore = fs.existsSync(quotaLive) ? fs.readFileSync(quotaLive, 'utf8') : null;
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const tools = (await rpc('tools/list', {})).result.tools;
    const FIVE = ['qq_list_stickers', 'qq_send_sticker', 'qq_collect_sticker', 'qq_add_sticker', 'qq_get_sticker_image'];
    const whale = read('src/mcp-snowluma-safe.js');
    for (const n of FIVE) {
      const t = tools.find((x) => x.name === n);
      assert.ok(t, `姐姐有 ${n}`);
      assert.ok(whale.includes(`'${n}'`), `小鲸鱼也有 ${n}`);
      assert.ok(!/控制台|花费|额度|预算|token|令牌|付费|会话 key/i.test(t.description + JSON.stringify(t.inputSchema)), `${n} 的说明干净`);
      assert.ok(!('key' in (t.inputSchema.properties || {})) && !('token' in (t.inputSchema.properties || {})), `${n} 不要 key / token`);
    }
    const props = (n) => Object.keys(tools.find((x) => x.name === n).inputSchema.properties || {});
    assert.deepEqual(props('qq_send_sticker').sort(), ['replyTo', 'stickerId', 'where']);
    assert.deepEqual(props('qq_collect_sticker').sort(), ['index', 'messageId', 'remark']);
    assert.deepEqual(props('qq_add_sticker').sort(), ['base64', 'remark', 'url']);
    assert.deepEqual(props('qq_get_sticker_image'), ['stickerId']);
    assert.match(tools.find((x) => x.name === 'qq_collect_sticker').description, /每天最多 20 张、每小时 10 张/);
    const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
    const txt = (r) => r.content.map((c) => c.text).join('');
    const c1 = await call('qq_collect_sticker', { messageId: '不是数字' });
    assert.equal(c1.isError, true);
    assert.match(txt(c1), /# 后面那串数字/);
    const a1 = await call('qq_add_sticker', {});
    assert.equal(a1.isError, true);
    assert.match(txt(a1), /url 和 base64 填一个/);
    const a2 = await call('qq_add_sticker', { base64: '!!!' });
    assert.match(txt(a2), /不该有的字符/);
    const s1 = await call('qq_send_sticker', { where: 'private:1', stickerId: 'x', replyTo: 'abc' });
    assert.match(txt(s1), /replyTo 填旁白里 # 后面那串数字/);
  } finally { child.kill(); }
  const quotaAfter = fs.existsSync(quotaLive) ? fs.readFileSync(quotaLive, 'utf8') : null;
  assert.equal(quotaAfter, quotaBefore, '没碰她真的收藏次数记录');
  // 接线：她的库和次数记录在她自己的 state 里，跟小鲸鱼的 state/ 分开
  const q = read('sister', 'qq-mcp.mjs');
  assert.match(q, /file: path\.join\((?:HERE, 'state'|STATE_DIR), 'stickers\.json'\)/);
  assert.match(q, /quotaFile: path\.join\((?:HERE, 'state'|STATE_DIR), 'sticker-collect\.json'\)/);
  assert.match(q, /const HERE = path\.dirname\(fileURLToPath\(import\.meta\.url\)\);/);
  assert.ok(!/safeFetchBuffer\(entry\.url/.test(q), '发送取图走 own-stickers（带内网防护）');
  ok('姐姐的工具：五件都注册、跟小鲸鱼同名、参数用 where / 消息号、说明干净；不碰 QQ 的失败路径说人话；她的库和次数记录在 sister/state');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n全部通过（${passed} 组）`);
