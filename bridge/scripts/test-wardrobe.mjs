// 衣柜（src/wardrobe.js）和它接进拍照、当下、我有什么、控制台的测试。只用临时目录，不碰活的脑子。
// 跑法：node scripts/test-wardrobe.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadWardrobe, putItem, wear, takeOff, removeItem, currentOutfit, readHomeImage, fetchImage, placeAllows, tellNow, wearFacts,
  countLine, consoleView, consoleImagePath, wardrobeAction, lookText, registerFile, WardrobeError, NOT_HERE, WARDROBE_TOOL
} from '../src/wardrobe.js';
import { buildPrompt, takePhoto } from '../src/photo.js';
import { createNowFacts } from '../src/now-facts.js';
import { whatIHave } from '../src/what-i-have.js';
import { createDaughtersConsole } from '../src/daughters-console.js';
import http from 'node:http';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (n) => { passed += 1; console.log(`✅ ${n}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wardrobe-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const NOW = Date.UTC(2026, 10, 5, 6); // 北京 14:00

try {
  const works = path.join(tmp, 'fish-works');
  const sisWorks = path.join(tmp, 'sis-works');

  {
    assert.deepEqual(loadWardrobe(works), { items: [], wearing: null });
    assert.equal(countLine(works), '', '没有衣柜不提');
    const it = putItem(works, { buffer: PNG, name: '奶白 开衫/', take: ['款式', '颜色', '颜色'], note: '袖口有珍珠扣', from: '家里的图' }, { now: NOW });
    assert.equal(it.name, '奶白开衫', '名字去掉空白和路径符号');
    assert.deepEqual(it.take, ['款式', '颜色'], '只取什么去重');
    assert.ok(fs.existsSync(path.join(works, '衣柜', '奶白开衫.png')));
    assert.throws(() => putItem(works, { buffer: PNG, name: '奶白开衫' }), WardrobeError, '同名不覆盖');
    assert.throws(() => putItem(works, { buffer: Buffer.from('hello'), name: 'x' }), WardrobeError, '不是图不收');
    assert.throws(() => putItem(works, { buffer: PNG, name: '  ' }), WardrobeError, '要起名');
    fs.writeFileSync(path.join(works, '衣柜', '旧白毛衣.jpg'), JPG); // 以前 outfitUrl 存的，没登记
    const w = loadWardrobe(works);
    assert.equal(w.items.length, 2);
    assert.deepEqual(w.items.find((x) => x.name === '旧白毛衣').take, [], '老文件也算一件');
    assert.equal(countLine(works), '衣柜里有 2 件（wardrobe 看）');
    ok('放进：起名、只取什么、同名 / 非图片拒；以前 outfitUrl 存的老图也算一件');
  }

  {
    assert.equal(currentOutfit(works, { now: NOW }).source, '平常');
    const cfg = { schedule: [{ from: '22:00', to: '07:00', wear: '旧白毛衣' }], sceneDefaults: { kitchen: '奶白开衫' } };
    assert.equal(currentOutfit(works, { now: Date.UTC(2026, 10, 5, 15), cfg }).item.name, '旧白毛衣', '北京 23 点按日程（跨午夜）');
    assert.equal(currentOutfit(works, { now: NOW, cfg, room: 'kitchen' }).source, '场景', '日程没排到，按场景');
    assert.equal(currentOutfit(works, { now: Date.UTC(2026, 10, 5, 15), cfg, room: 'kitchen' }).source, '日程', '日程 > 场景');
    assert.equal(currentOutfit(works, { now: NOW, cfg: { sceneDefaults: { kitchen: '没有这件' } }, room: 'kitchen' }).source, '平常', '兜底指到没有的衣服就跳过');
    wear(works, '奶白开衫', { now: NOW });
    const cur = currentOutfit(works, { now: Date.UTC(2026, 10, 5, 15), cfg, room: 'kitchen' });
    assert.equal(cur.source, '自己挑的'); assert.equal(cur.item.name, '奶白开衫', '她挑的压过日程和场景');
    assert.throws(() => wear(works, '没有的'), /衣柜里没有/);
    assert.match(lookText(works, { now: NOW }), /现在穿着「奶白开衫」（11-05 14:00 换上的）/);
    assert.equal(takeOff(works).name, '奶白开衫');
    assert.equal(loadWardrobe(works).wearing, null);
    ok('穿什么：她挑的永远优先；没挑才 日程 > 场景 > 平常');
  }

  {
    wear(works, '旧白毛衣', { now: NOW });
    const r = removeItem(works, '旧白毛衣', { now: NOW });
    assert.ok(r.wasWearing);
    assert.equal(loadWardrobe(works).wearing, null, '拿掉正穿着的，换回平常那身');
    assert.equal(fs.readdirSync(path.join(works, '衣柜', '拿掉的')).length, 1, '挪进拿掉的，不删');
    assert.equal(loadWardrobe(works).items.length, 1);
    ok('拿掉：挪进 衣柜/拿掉的/，正穿着就换回平常那身');
  }

  {
    const home = path.join(tmp, 'home');
    fs.mkdirSync(path.join(home, '脑子'), { recursive: true });
    fs.writeFileSync(path.join(home, '脑子', 'a.png'), PNG);
    fs.writeFileSync(path.join(home, '脑子', 'b.txt'), 'hi');
    fs.writeFileSync(path.join(tmp, 'outside.png'), PNG);
    assert.equal(readHomeImage([home], '脑子/a.png').length, PNG.length);
    for (const bad of [path.join(tmp, 'outside.png'), '../outside.png', '脑子/../../outside.png', 'C:/Windows/x.png', '\\\\server\\x.png']) assert.throws(() => readHomeImage([home], bad), WardrobeError, `不认：${bad}`);
    assert.throws(() => readHomeImage([home], '脑子/b.txt'), /不是图片/);
    let linked = false;
    try { fs.symlinkSync(tmp, path.join(home, 'out'), 'junction'); linked = true; } catch { /* 没权限建链接就跳过 */ }
    if (linked) assert.throws(() => readHomeImage([home], 'out/outside.png'), WardrobeError, '链接指到家外面不认');
    await assert.rejects(fetchImage('file:///c:/x.png'), WardrobeError);
    assert.equal((await fetchImage('https://example.com/a.png', { fetchImpl: async (u, max, o) => { assert.equal(o.requireImage, true); return PNG; } })).length, PNG.length, '网上的图走 safe-fetch（只认图片）');
    ok(`参考图来源：只认家里的相对路径（绝对路径、..、盘符、UNC${linked ? '、指到外面的链接' : ''}都拒），网上的走 safe-fetch`);
  }

  {
    assert.equal(placeAllows('', []), true, '她自己待着');
    assert.equal(placeAllows('private:1', []), true);
    assert.equal(placeAllows('group:9', ['8']), false, '别人的群');
    assert.equal(placeAllows('group:8', ['8']), true, '小房子');
    const me = { who: 'fish', worksDir: works };
    await assert.rejects(wardrobeAction(me, { action: 'wear', name: '奶白开衫' }, { allowed: false }), (e) => e.message === NOT_HERE);
    await assert.rejects(wardrobeAction(me, { action: 'put', name: 'x' }, { allowed: false, getImage: async () => ({ buffer: PNG }) }), (e) => e.message === NOT_HERE);
    assert.match((await wardrobeAction(me, { action: 'look' }, { allowed: false })).text, /衣柜里有 1 件/, '群里能看');
    assert.equal(loadWardrobe(works).wearing, null, '被拒时什么都没动');
    ok('防群友：别人的群里放、换、拿掉都拒，看可以');
  }

  {
    const selfFile = path.join(tmp, 'fish-now.json'), sibFile = path.join(tmp, 'sis-now.json');
    const me = { who: 'fish', worksDir: works, selfNowFile: selfFile, sibNowFile: sibFile };
    const r = await wardrobeAction(me, { action: 'wear', name: '奶白开衫' }, { now: NOW, localNow: () => NOW + 3 * 3600e3 });
    assert.match(r.text, /换上了「奶白开衫」.*姐姐/);
    const mine = createNowFacts(selfFile).valid(), hers = createNowFacts(sibFile).valid();
    assert.equal(mine.find((f) => f.slot === 'wear:self').text, '你穿着衣柜里的「奶白开衫」（照图只取款式、颜色）');
    assert.equal(hers.find((f) => f.slot === 'wear:sib').text, '妹妹穿着她衣柜里的「奶白开衫」（照图只取款式、颜色）');
    assert.equal(mine[0].at, NOW + 3 * 3600e3, '当下里记本机时钟');
    await wardrobeAction(me, { action: 'takeoff' }, { now: NOW });
    assert.equal(createNowFacts(sibFile).valid().filter((f) => f.slot === 'wear:sib').map((f) => f.text).join(), '妹妹穿着平常那身（设定图里那套）', '换回也告诉对方，旧的那条作废');
    assert.equal(tellNow({ who: 'sister', item: null, selfFile: '', sibFile: '' }), 0);
    assert.equal(wearFacts('sister', { name: 'dress', take: [] }).self, '你穿着衣柜里的「dress」', '英文名的 s 不被吃掉（setSlot 的正则修了）');
    const look = await wardrobeAction(me, { action: 'look', name: '奶白开衫' });
    assert.equal(look.image.mime, 'image/png');
    const put = await wardrobeAction(me, { action: 'put', name: '收到的裙子', take: '款式，材质' }, { now: NOW, getImage: async () => ({ buffer: JPG, from: '收到的图' }) });
    assert.match(put.text, /只取款式、材质/);
    ok('换上 / 换回写进两个人的当下（同一格只留一条）；看一件能看到图；收到的图能放进来');
  }

  {
    // 拍照：10-31 定稿的那几句一字不差，衣服那一项只多「只照……来换」
    const base = { who: 'fish', what: '在客厅', scene: '客厅', timeLine: 't' };
    const plain = buildPrompt(base);
    assert.match(plain, /衣服：画面里写了穿什么/);
    assert.equal(buildPrompt({ ...base, outfits: [] }), plain, '没衣服：跟以前一样');
    assert.match(buildPrompt({ ...base, hasOutfit: true }), /\n图2是她这次想穿的衣服，给她换上这身衣服（只换衣服，人还是设定图里的她）。\n/, 'hasOutfit 老写法照旧');
    assert.equal(buildPrompt({ ...base, outfits: [{ who: 'fish' }] }), buildPrompt({ ...base, hasOutfit: true }), '没写只取什么：跟定稿一字不差');
    const taken = buildPrompt({ ...base, outfits: [{ who: 'fish', take: ['款式', '颜色'] }] });
    assert.match(taken, /图2是她这次想穿的衣服，给她换上这身衣服（只照这张图里衣服的款式、颜色来换，图里的人、脸、姿势、背景都不照它；只换衣服，人还是设定图里的她）。/);
    assert.equal(taken.replace(/（只照[^；]*；/, '（'), buildPrompt({ ...base, hasOutfit: true }), '除了衣服那一句，别的都没动');
    const both = buildPrompt({ ...base, kind: 'together', outfits: [{ who: 'fish' }, { who: 'sister', take: ['颜色'] }] });
    assert.match(both, /图3是蓝发女孩这次想穿的衣服/); assert.match(both, /图4是橘发女孩这次想穿的衣服，给橘发女孩换上这身衣服（只照这张图里衣服的颜色来换/);
    ok('拍照提示词：老大定的部分不变，衣服那句只多「只照哪几样」；合照两人各一件按图几排');
  }

  {
    const root = path.join(tmp, 'root');
    fs.mkdirSync(path.join(root, 'state'), { recursive: true });
    fs.mkdirSync(path.join(root, '家', '小鲸鱼', '形象图'), { recursive: true });
    fs.mkdirSync(path.join(root, 'sister', 'home', '人设'), { recursive: true });
    fs.writeFileSync(path.join(root, '家', '小鲸鱼', '形象图', 'sheet-top.png'), PNG);
    fs.writeFileSync(path.join(root, 'sister', 'home', '人设', '设定图-全身三视图.jpg'), JPG);
    fs.writeFileSync(path.join(root, 'state', 'image-api-key.txt'), 'k-123456789\n');
    let sent;
    const api = async (u, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }) }; };
    putItem(sisWorks, { buffer: JPG, name: '黑裙', take: ['款式'] }, { now: NOW });
    wear(sisWorks, '黑裙', { now: NOW });
    wear(works, '奶白开衫', { now: NOW });
    const r = await takePhoto({ root, who: 'fish', worksDir: works, otherWorksDir: sisWorks, what: '自拍', scene: '客厅' }, { fetchImpl: api, now: NOW });
    assert.equal(sent.image.length, 2, '自拍：设定图 + 她换上的那件');
    assert.equal(r.outfit, '奶白开衫.png'); assert.equal(r.outfitSource, '自己挑的');
    assert.match(sent.prompt, /只照这张图里衣服的款式、颜色来换/);
    await takePhoto({ root, who: 'fish', worksDir: works, otherWorksDir: sisWorks, kind: 'together', what: '合照', scene: '客厅' }, { fetchImpl: api, now: NOW });
    assert.equal(sent.image.length, 4, '合照：两张设定图 + 两人各自换上的');
    assert.match(sent.prompt, /图4是橘发女孩这次想穿的衣服/);
    await takePhoto({ root, who: 'fish', worksDir: works, otherWorksDir: sisWorks, kind: 'them', what: '拍姐姐', scene: '客厅' }, { fetchImpl: api, now: NOW });
    assert.equal(sent.image.length, 2, '拍对方：她的设定图 + 她自己换上的那件');
    assert.match(sent.prompt, /图2是这次给她换上的衣服，给她换上这身衣服（只照这张图里衣服的款式来换/);
    takeOff(works);
    const r2 = await takePhoto({ root, who: 'fish', worksDir: works, otherWorksDir: sisWorks, what: '自拍', scene: '客厅' }, { fetchImpl: api, now: NOW });
    assert.equal(sent.image.length, 1); assert.equal(r2.outfit, ''); assert.match(sent.prompt, /衣服：画面里写了穿什么/, '没换就跟以前一样');
    const r3 = await takePhoto({ root, who: 'fish', worksDir: works, outfitUrl: 'https://e.com/a.png', outfitName: '网上那件', what: '自拍', scene: '客厅' }, { fetchImpl: api, outfitFetch: async () => PNG, now: NOW });
    assert.equal(r3.outfitSource, '这次给的');
    assert.equal(loadWardrobe(works).items.find((x) => x.name === '网上那件').from, '网上的图', 'outfitUrl 存进来的也登记上');
    assert.equal(registerFile(works, '网上那件.png', { now: NOW + 1 }).at, NOW, '登记过不重复登记');
    ok('拍照前看衣柜：换上的那件自动穿；合照、拍对方照对方换上的；没换跟以前一样；outfitUrl 存的进登记');
  }

  {
    const v = consoleView(works, { now: NOW });
    assert.ok(v.ok); assert.ok(v.items.every((x) => !/[\\/]/.test(x.file)), '控制台不给本机路径');
    assert.equal(consoleImagePath(works, '奶白开衫.png'), path.join(works, '衣柜', '奶白开衫.png'));
    for (const bad of ['../x.png', '衣柜.json', 'a/奶白开衫.png', '没登记.png', '']) assert.equal(consoleImagePath(works, bad), '', `不给：${bad}`);
    // 接口：令牌、列表、取图、路径穿越；家页这一段不拼 HTML
    const TOK = 'tok-0123456789abcdef';
    const worksOf = (who) => (who === 'fish' ? works : sisWorks);
    const wardrobe = { list: (who) => consoleView(worksOf(who), { now: NOW }), imagePath: (who, f) => consoleImagePath(worksOf(who), f) };
    const dc = createDaughtersConsole({ data: { wardrobe, skew: () => 0, bjDay: () => '' }, live: null, publicDir: path.join(ROOT, 'public'), isAuthed: (rq) => String(rq.headers['x-console-token'] ?? '') === TOK, fish: {} });
    const srv = http.createServer(async (rq, rs) => {
      const url = new URL(rq.url, 'http://127.0.0.1');
      const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };
      if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody: async () => ({}), headers: {} }))) sendJson({ ok: false }, 404);
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const get = async (p, token = TOK) => { const rs = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { headers: token ? { 'x-console-token': token } : {} }); return { status: rs.status, type: rs.headers.get('content-type'), buf: Buffer.from(await rs.arrayBuffer()) }; };
    try {
      assert.equal((await get('/api/daughters/wardrobe?who=fish', '')).status, 403, '没令牌');
      assert.equal((await get('/api/daughters/wardrobe-image?who=fish&name=x.png', '')).status, 403, '取图也要令牌');
      const l = JSON.parse((await get('/api/daughters/wardrobe?who=sister')).buf.toString());
      assert.deepEqual([l.ok, l.wearing.name, l.items[0].name], [true, '黑裙', '黑裙']);
      assert.equal((await get('/api/daughters/wardrobe?who=mom')).status, 400);
      const img = await get(`/api/daughters/wardrobe-image?who=fish&name=${encodeURIComponent('奶白开衫.png')}`);
      assert.deepEqual([img.status, img.type, img.buf.length], [200, 'image/png', PNG.length]);
      for (const n of ['..%2F..%2Fstate%2Fimage-api-key.txt', '%E8%A1%A3%E6%9F%9C.json', 'a%5Cb.png']) assert.equal((await get(`/api/daughters/wardrobe-image?who=fish&name=${n}`)).status, 404, `取不到：${n}`);
      assert.equal((await get('/api/daughters/wardrobe-image?who=state&name=a.png')).status, 404);
    } finally { srv.close(); }
    const html = fs.readFileSync(path.join(ROOT, 'public', 'home.html'), 'utf8');
    const part = html.slice(html.indexOf('// ── 衣柜（2026-11-05）'), html.indexOf("document.addEventListener('keydown'"));
    assert.ok(part.length > 200);
    assert.doesNotMatch(part, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|method:\s*'POST'/, '衣柜这段只读、全用节点写，不拼 HTML');
    ok('控制台：只读列表、不带路径；取图只认衣柜里登记过的文件名；接口要令牌、穿越 404；家页不拼 HTML');
  }

  {
    const brain = path.join(tmp, 'brain');
    fs.mkdirSync(path.join(brain, '日子', '读书'), { recursive: true });
    fs.mkdirSync(path.join(brain, '作品'), { recursive: true });
    fs.cpSync(path.join(works, '衣柜'), path.join(brain, '作品', '衣柜'), { recursive: true });
    const toolset = fs.readFileSync(path.join(ROOT, 'workspace', '工具集.md'), 'utf8');
    const r = whatIHave(tmp, 'fish', { toolsetText: toolset, readingDir: path.join(brain, '日子', '读书') });
    const n = loadWardrobe(path.join(brain, '作品')).items.length;
    assert.ok(r.lines.includes(`· 衣柜里有 ${n} 件（wardrobe 看）`), '只给件数');
    assert.ok(!/该穿|换一件|试试/.test(r.text), '不催');
    assert.ok(!whatIHave(tmp, 'fish', { toolsetText: toolset }).text.includes('衣柜里有'), '找不到衣柜不提');
    ok('我有什么：一句「衣柜里有几件」，只给事实');
  }

  {
    const ts = fs.readFileSync(path.join(ROOT, 'workspace', '工具集.md'), 'utf8');
    assert.match(ts, /- \*\*衣柜\*\*（🐳📖 一样，2026-11-05）：wardrobe。/);
    for (const f of ['src/mcp-snowluma-safe.js', 'sister/qq-mcp.mjs']) {
      const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert.match(s, /WARDROBE_TOOL\.name/, `${f} 注册了衣柜`);
      assert.match(s, /placeAllows\(/, `${f} 防群友`);
      assert.match(s, /otherWorksDir: (?:IS_SISTER \? )?brainOf\('(sister|whale)'\)\.works/, `${f} 拍照带上对方的衣柜`);
    }
    assert.equal(WARDROBE_TOOL.name, 'wardrobe');
    ok('两边都接上了：衣柜工具、防群友、拍照看对方衣柜；工具集写了');
  }

  console.log(`\n全部通过：${passed} 组`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
