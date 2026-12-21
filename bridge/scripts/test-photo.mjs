// 拍照（src/photo.js）：喂哪几张参考图、提示词、衣柜只认自己的文件、每天上限、Key 不外泄、出错的话。全部用假的接口，不联网、不花钱。
// 2026-11-02 加：北京时间按时钟偏差、防多手、分辨率、姐妹情深相册（src/photo-album.js）和控制台相册接口。全部用临时目录和 127.0.0.1 随机端口，不碰活的 config.json / 桥接 / 照片。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { takePhoto, buildPrompt, closetFile, readKey, usedToday, PhotoError, PHOTO_DEFAULTS, timeLine, lightOf, clockSkewMs, realNowMs, handsLine, bothInFrame, realWords } from '../src/photo.js';
import { createPhotoAlbum, imageSize, parsePhotoMd } from '../src/photo-album.js';
import { createDaughtersConsole } from '../src/daughters-console.js';
import { goTo } from '../src/home.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
fs.mkdirSync(path.join(root, 'state'), { recursive: true });
fs.mkdirSync(path.join(root, '家', '小鲸鱼', '形象图'), { recursive: true });
fs.mkdirSync(path.join(root, 'sister', 'home', '人设'), { recursive: true });
fs.writeFileSync(path.join(root, '家', '小鲸鱼', '形象图', 'sheet-top.png'), PNG);
fs.writeFileSync(path.join(root, 'sister', 'home', '人设', '设定图-全身三视图.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]));
const works = path.join(root, 'works');
fs.mkdirSync(works);
const KEY = 'test-key-1234567890-abcdef';

assert.throws(() => readKey(root), PhotoError, '没 Key 时好好说');
fs.writeFileSync(path.join(root, 'state', 'image-api-key.txt'), `# 说明\n# 再一行\n${KEY}\n`);
assert.equal(readKey(root), KEY);
ok('Key：跳过说明行；没填时给她一句人话');

let sent = null;
const fakeApi = (status = 200, body = { data: [{ b64_json: PNG.toString('base64') }] }) => async (url, init) => { sent = { url, body: JSON.parse(init.body), auth: init.headers.Authorization }; return { ok: status === 200, status, text: async () => JSON.stringify(body) }; };
const r = await takePhoto({ root, who: 'fish', worksDir: works, what: '在值班室比耶', scene: '值班室' }, { fetchImpl: fakeApi(), now: Date.UTC(2026, 9, 31, 13) });
assert.equal(sent.body.image.length, 1, '自拍只喂她自己的人设图');
assert.match(sent.body.image[0], /^data:image\/png;base64,/);
assert.match(sent.body.prompt, /蓝发女孩的设定图/);
assert.doesNotMatch(sent.body.prompt, /妹妹|姐姐/, '给模型的话里不叫妹妹 / 姐姐（会被画小 / 画老）');
assert.match(sent.body.prompt, /成年女性/);
assert.match(sent.body.prompt, /不要出现法令纹/, '脸要平整（老大：笑起来法令纹太深、没少女感）');
assert.match(sent.body.prompt, /脸的画法：五官照设定图的二次元动漫画法[^\n]*不要画成真人脸/, '脸照二次元画法（11-01 老大：睡颜被画成真人娃娃脸、不像姐姐）');
assert.match(sent.body.prompt, /在值班室比耶/);
assert.equal(sent.body.watermark, false);
assert.ok(fs.existsSync(r.saved.file) && /照片/.test(r.saved.file), '存进作品/照片');
assert.equal(usedToday(root, 'fish', Date.UTC(2026, 9, 31, 13)), 1);
ok('自拍：喂人设图、提示词带画面、存进照片、记一张');

await takePhoto({ root, who: 'sister', worksDir: works, kind: 'together', scene: '客厅' }, { fetchImpl: fakeApi(), now: Date.UTC(2026, 9, 31, 13) });
assert.equal(sent.body.image.length, 2, '合照两张人设图都喂');
assert.match(sent.body.image[1], /^data:image\/jpeg;base64,/);
assert.match(sent.body.prompt, /图1是蓝发女孩.*图2是橘发女孩/s);
assert.match(sent.body.prompt, /头一样大/);
assert.match(sent.body.prompt, /呆毛、鲸鱼耳朵、鲸鱼尾巴、女仆头饰只有蓝发女孩有/, '合照点明各自独有的特征，免得串人');
ok('合照：两人的人设图一起喂，图1妹妹图2姐姐');

fs.mkdirSync(path.join(works, '衣柜'));
fs.writeFileSync(path.join(works, '衣柜', '白毛衣.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
assert.throws(() => closetFile(works, '../../state/image-api-key.txt'), /只填衣柜里的文件名/);
assert.throws(() => closetFile(works, 'C:\Windows\a.png'), /只填衣柜里的文件名/);
assert.throws(() => closetFile(works, '没有的.jpg'), /衣柜里现在有：白毛衣.jpg/);
await takePhoto({ root, who: 'fish', worksDir: works, outfitFile: '白毛衣.jpg', scene: 'x' }, { fetchImpl: fakeApi(), now: Date.UTC(2026, 9, 31, 13) });
assert.equal(sent.body.image.length, 2);
assert.match(sent.body.prompt, /图2是她这次想穿的衣服/);
const got = await takePhoto({ root, who: 'fish', worksDir: works, outfitUrl: 'https://example.com/a.png', outfitName: '水手服', scene: 'x' }, { fetchImpl: fakeApi(), outfitFetch: async () => ({ buffer: PNG }), now: Date.UTC(2026, 9, 31, 13) });
assert.equal(got.outfit, '水手服.png');
assert.ok(fs.existsSync(path.join(works, '衣柜', '水手服.png')), '网上的衣服存进衣柜');
await assert.rejects(takePhoto({ root, who: 'fish', worksDir: works, outfitUrl: 'file:///C:/x.png', scene: 'x' }, { fetchImpl: fakeApi() }), /http 或 https/);
await assert.rejects(takePhoto({ root, who: 'fish', worksDir: works, outfitUrl: 'https://example.com/a.html', scene: 'x' }, { fetchImpl: fakeApi(), outfitFetch: async () => ({ buffer: Buffer.from('<html>') }) }), /不是图片/);
ok('衣服：衣柜只认自己的文件名、网上的图存进衣柜、不是图片 / 不是网址不收');

await assert.rejects(takePhoto({ root, who: 'sister', worksDir: works, scene: 'x' }, { fetchImpl: fakeApi(429, { error: { code: 'SetLimitExceeded', message: `key ${KEY}` } }) }), (e) => /老大那边要去看一眼/.test(e.message) && !e.message.includes(KEY));
await assert.rejects(takePhoto({ root, who: 'sister', worksDir: works, scene: 'x' }, { fetchImpl: async () => { throw new Error(`boom ${KEY}`); } }), (e) => !e.message.includes(KEY));
assert.equal(sent.auth, `Bearer ${KEY}`);
ok('出错：额度停了、连不上都给人话，Key 不出现在给她的话里');

for (let i = usedToday(root, 'fish', Date.UTC(2026, 9, 31, 13)); i < 6; i++) await takePhoto({ root, who: 'fish', worksDir: works, scene: 'x' }, { fetchImpl: fakeApi(), now: Date.UTC(2026, 9, 31, 13) });
await assert.rejects(takePhoto({ root, who: 'fish', worksDir: works, scene: 'x' }, { fetchImpl: fakeApi(), now: Date.UTC(2026, 9, 31, 13) }), /今天已经拍了 6 张/);
await takePhoto({ root, who: 'fish', worksDir: works, scene: 'x' }, { fetchImpl: fakeApi(), now: Date.UTC(2026, 10, 1, 13) });
ok('每人每天 6 张，第二天重新算');

assert.match(buildPrompt({ who: 'fish', style: 'real' }), /写实照片/);
assert.doesNotMatch(buildPrompt({ who: 'fish' }), /水彩/, '默认画风照抱着睡那张，不带水彩');
assert.match(buildPrompt({ who: 'fish', what: '我一手举着手机自拍，另一只手比耶' }), /伸长胳膊自拍，另一只手比耶/);
assert.match(buildPrompt({ who: 'fish', kind: 'them', what: '我举着手机偷拍她' }), /举着手机偷拍/, '拍对方时不改');
ok('画风可选：默认跟人设图一样，real 是写实');
// ════ 2026-11-02：北京时间 / 防多手 / 分辨率 / 姐妹情深相册 ════════════════════════════════════════
const mkRoot = (tag) => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), `photo-${tag}-`));
  fs.mkdirSync(path.join(r, 'state'), { recursive: true });
  fs.mkdirSync(path.join(r, '家', '小鲸鱼', '形象图'), { recursive: true });
  fs.mkdirSync(path.join(r, 'sister', 'home', '人设'), { recursive: true });
  fs.mkdirSync(path.join(r, '共享', '家'), { recursive: true });
  fs.writeFileSync(path.join(r, '家', '小鲸鱼', '形象图', 'sheet-top.png'), PNG);
  fs.writeFileSync(path.join(r, 'sister', 'home', '人设', '设定图-全身三视图.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]));
  fs.writeFileSync(path.join(r, 'state', 'image-api-key.txt'), `${KEY}\n`);
  return r;
};
const H3 = 3 * 3600e3;
const writeSkew = (r, skewMs) => fs.writeFileSync(path.join(r, 'state', 'clock-skew.json'), JSON.stringify({ skewMs, measuredAt: '2026-11-02T10:14:58.138Z' }));
const writeWeather = (r, w) => fs.writeFileSync(path.join(r, '共享', '家', '天气.json'), JSON.stringify({ rain: false, sunny: true, tempC: 15.5, sunrise: 6.17, sunset: 17.07, text: '晴', code: 0, isDay: true, ...w }));
const worksOf = (r, name) => { const d = path.join(r, `${name}-works`); fs.mkdirSync(d, { recursive: true }); return d; };
// 一张指定像素的假 PNG / JPEG（只有头）
const pngOf = (w, h) => { const b = Buffer.alloc(33); Buffer.from('89504e470d0a1a0a', 'hex').copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
const jpegOf = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0, 0, 0, 0, 0, 0, 0]);
const stampOf = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1-');
let sentP = null;
const fakeApiP = (png = pngOf(720, 1280)) => async (url, init) => { sentP = { url, body: JSON.parse(init.body) }; return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }) }; };

// ── 1. 北京时间按时钟偏差 ──
{
  const r1 = mkRoot('bj');
  const w1 = worksOf(r1, 'fish');
  writeSkew(r1, H3);
  // 真实北京时间 15:30（11-02）；本机时钟快 3 小时，所以本机显示的是 18:30
  const realMs = Date.UTC(2026, 10, 2, 7, 30);
  const localMs = realMs + H3;
  writeWeather(r1, { at: localMs });
  // 12-19：照片只在她身后有窗时才写外面（11-08 定的），客厅默认那个取景身后是墙；放到姐姐屋（身后是西窗）才看得到「外面」那句
  goTo(r1, 'fish', 'sisterRoom', { now: localMs });
  const a = await takePhoto({ root: r1, who: 'fish', worksDir: w1, what: '在屋里喝茶' }, { fetchImpl: fakeApiP(), clock: () => localMs });
  assert.match(sentP.body.prompt, /拍照这一刻是北京时间 15:30（下午；今天日出 06:10、日落 17:04；主人所在城市此刻晴，16℃）/, '提示词里写的是校正后的北京时间，不是本机时钟的 18:30');
  assert.doesNotMatch(sentP.body.prompt, /北京时间 18:30/);
  assert.match(sentP.body.prompt, /光线：下午的光偏暖偏黄/);
  assert.match(sentP.body.prompt, /场景：[^\n]*下午的太阳从客厅西窗斜进来/, '「外面」也按真实时间取（按本机 18:30 算已经日落、太阳那句是空的）');
  assert.doesNotMatch(sentP.body.prompt, /场景：[^\n]*灯亮着/);
  assert.match(path.basename(a.saved.file), /^20261102-1530-自拍\.png$/, '文件名是真实北京时间');
  assert.match(fs.readFileSync(a.saved.file.replace(/\.png$/, '.md'), 'utf8'), /^# 自拍 2026-11-02 15:30\n[\s\S]*时钟：已校正\n(画：[^\n]+\n)?$/); // 12-17 起末尾多一行用谁画的

  // 本机已经过了午夜（11-03 02:50），真实还是 11-02 23:50：每天限额按真实日子算，光线是深夜
  const real2 = Date.UTC(2026, 10, 2, 15, 50);
  writeWeather(r1, { at: real2 + H3, text: '晴朗的夜空', isDay: false, sunny: false });
  await takePhoto({ root: r1, who: 'fish', worksDir: w1, scene: '灯室', what: '守夜' }, { fetchImpl: fakeApiP(), clock: () => real2 + H3 });
  assert.match(sentP.body.prompt, /北京时间 23:50（深夜；/);
  assert.match(sentP.body.prompt, /没有日光，不要画蓝天、白云和太阳/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(r1, 'state', 'photo-usage.json'), 'utf8')).day, '2026-11-02', '本机已经是 11-03，限额的日子还是真实的 11-02');
  assert.ok(fs.existsSync(path.join(w1, '照片', '20261102-2350-自拍.png')));

  // 阴雨天不要画明晃晃的太阳；天气文件太旧就不提天气
  const noon = Date.UTC(2026, 10, 2, 4, 0);
  writeWeather(r1, { at: noon + H3, rain: true, text: '小雨', code: 61 });
  assert.match(timeLine(r1, noon, H3), /北京时间 12:00（中午；[^）]*主人所在城市此刻小雨，16℃，在下雨）[\s\S]*阴雨天，没有直射阳光/);
  writeWeather(r1, { at: noon + H3 - 7 * 3600e3, rain: true, text: '小雨', code: 61 });
  assert.doesNotMatch(timeLine(r1, noon, H3), /主人所在城市此刻|阴雨天/, '天气文件超过 6 小时没更新就不说天气，只按钟点');

  // 各个钟点的光线
  const L = (h) => lightOf(h, 6.17, 17.07)[0];
  assert.deepEqual([2, 5.6, 6.3, 8, 12, 15, 16.5, 17.0, 17.4, 18.5, 23].map(L), ['深夜', '黎明', '日出', '上午', '中午', '下午', '傍晚', '日落', '日落后', '夜里', '深夜']);
  assert.equal(L(17.6), '日落后');

  // 偏差文件读不到 / 不合理（超过 12 小时）就当 0，不让时间乱跳
  assert.equal(clockSkewMs(r1), H3);
  assert.equal(clockSkewMs(path.join(r1, 'nope')), 0);
  writeSkew(r1, 20 * 3600e3);
  assert.equal(clockSkewMs(r1), 0);
  fs.writeFileSync(path.join(r1, 'state', 'clock-skew.json'), '{坏的');
  assert.equal(clockSkewMs(r1), 0);
  assert.equal(realNowMs(r1, 1_000_000_000), 1_000_000_000);
  writeSkew(r1, 10_797_124);
  assert.equal(realNowMs(r1, 50_000_000_000), 50_000_000_000 - 10_797_124);
  // 显式给 now（测试 / 别处已经校正过的真实时间）就原样用，不再扣偏差
  const b = await takePhoto({ root: r1, who: 'sister', worksDir: worksOf(r1, 'sister'), scene: 'x', what: 'y' }, { fetchImpl: fakeApiP(), now: Date.UTC(2026, 10, 3, 1, 5) });
  assert.match(path.basename(b.saved.file), /^20261103-0905-/);
  ok('北京时间：提示词有「时间与天色」、文件名 / 记录 / 限额日子 / 场景都按 本机时钟 - 时钟偏差，阴雨和旧天气、坏偏差文件都处理');
}

// ── 2. 防多手多指 ──
{
  const r2 = mkRoot('hands');
  const w2 = worksOf(r2, 'fish');
  const now2 = Date.UTC(2026, 10, 2, 4, 0);
  await takePhoto({ root: r2, who: 'fish', worksDir: w2, scene: 'x', what: '比耶' }, { fetchImpl: fakeApiP(), now: now2 });
  assert.match(sentP.body.prompt, /人数与手：画面里只有蓝发女孩一个人，没有第二个人。她只有两只手、两条胳膊，每只手五根手指[^\n]*加起来不超过两只手/);
  assert.match(sentP.body.prompt, /不要出现第三只手、多出来的手指或胳膊、重复的手、变形的手/);
  assert.doesNotMatch(sentP.body.prompt, /妹妹|姐姐/, '自拍提示词里还是只叫发色');
  await takePhoto({ root: r2, who: 'fish', worksDir: w2, kind: 'them', scene: 'x', what: '偷拍她睡着' }, { fetchImpl: fakeApiP(), now: now2 + 60e3 });
  assert.match(sentP.body.prompt, /人数与手：画面里只有橘发女孩一个人[^\n]*不超过两只手/, '拍对方：画面里只有对方，拍的人不入镜');
  await takePhoto({ root: r2, who: 'fish', worksDir: w2, kind: 'together', scene: 'x' }, { fetchImpl: fakeApiP(), now: now2 + 120e3 });
  assert.match(sentP.body.prompt, /人数与手：画面里正好两个人，蓝发女孩和橘发女孩，没有第三个人。每人恰好两只手、两条胳膊[^\n]*最多四只手[^\n]*连到自己的肩膀[^\n]*数清楚是谁的哪只手/);
  assert.match(sentP.body.prompt, /每人只有两只手两条胳膊/, '老大挑过的「结构与透视」里原来那句还在');
  await takePhoto({ root: r2, who: 'fish', worksDir: w2, scene: 'x', what: '凑在床边自拍，姐姐在身后睡着' }, { fetchImpl: fakeApiP(), now: now2 + 180e3 });
  assert.match(sentP.body.prompt, /人数与手：画面里正好两个人/, '自拍里姐姐也入镜：按两个人算');
  // 方舟这个接口没有 negative prompt 参数，请求里不能带（带了可能整条报错）：只靠正向约束
  assert.equal(Object.keys(sentP.body).sort().join(','), 'image,model,prompt,response_format,size,watermark');
  assert.ok(!('negative_prompt' in sentP.body));
  assert.ok(handsLine({ who: 'sister', kind: 'selfie' }).includes('橘发女孩一个人'));
  ok('防多手：每张都有「人数与手」（自拍 / 拍对方 / 合照各一种写法），请求里没有 negative_prompt');
}

// ── 3. 分辨率 ──
{
  const r3 = mkRoot('size');
  const now3 = Date.UTC(2026, 10, 2, 4, 0);
  const res = await takePhoto({ root: r3, who: 'fish', worksDir: worksOf(r3, 'fish'), scene: 'x', what: 'y' }, { fetchImpl: fakeApiP(pngOf(720, 1280)), now: now3 });
  assert.equal(PHOTO_DEFAULTS.size, '720x1280', '老大要的 720p（竖拍，720 宽 1280 高）');
  assert.equal(sentP.body.size, '720x1280', '实际传给接口的 size');
  assert.deepEqual(res.px, { w: 720, h: 1280 });
  assert.equal(`${res.px.w}x${res.px.h}`, sentP.body.size, '回来的图的像素和请求的 size 一致');
  assert.doesNotMatch(sentP.body.prompt, /720|1080|2K|4K|分辨率|高清/, '提示词里不写分辨率（尺寸只由 size 参数管）');
  assert.deepEqual(imageSize(jpegOf(720, 1280)), { w: 720, h: 1280 });
  assert.deepEqual(imageSize(pngOf(1584, 2816)), { w: 1584, h: 2816 });
  assert.equal(imageSize(Buffer.from('not an image at all, just text....')), null);
  // 配置里改了 photo.size 就按配置传
  await takePhoto({ root: r3, who: 'fish', worksDir: worksOf(r3, 'fish'), scene: 'x', what: 'y' }, { fetchImpl: fakeApiP(), cfg: { size: '1080x1920' }, now: now3 + 60e3 });
  assert.equal(sentP.body.size, '1080x1920');
  ok('分辨率：默认 720x1280 就是传给接口的 size，回来的图像素一致，提示词里不写分辨率');
}

// ── 4. 姐妹情深 ──
{
  const r4 = mkRoot('album');
  const wf = worksOf(r4, 'fish'), ws = worksOf(r4, 'sister');
  const t0 = Date.UTC(2026, 10, 2, 12, 8);
  const got = await takePhoto({ root: r4, who: 'fish', worksDir: wf, kind: 'together', scene: '灯室', what: '并排坐在透镜前，手牵着手' }, { fetchImpl: fakeApiP(), now: t0 });
  const adir = path.join(r4, '共享', '姐妹情深');
  assert.ok(fs.existsSync(got.saved.file), '各自家里那份照样存');
  assert.equal(got.album.file, path.join(adir, `${stampOf(t0)}-合照-妹妹拍.png`));
  assert.ok(fs.existsSync(got.album.file) && fs.existsSync(got.album.file.replace(/\.png$/, '.md')), '照片和记录一起进相册');
  const md = fs.readFileSync(got.album.file.replace(/\.png$/, '.md'), 'utf8');
  assert.match(md, /^# 合照 2026-11-02 20:08\n\n拍照的人：妹妹（小鲸鱼）\n画面里：妹妹和姐姐\n\n画面：并排坐在透镜前，手牵着手\n\n在：[^\n]+\n时钟：已校正\n(画：[^\n]+\n)?$/);
  assert.deepEqual(fs.readFileSync(got.album.file), fs.readFileSync(got.saved.file));
  const s2 = await takePhoto({ root: r4, who: 'sister', worksDir: ws, kind: 'together', scene: '灯室' }, { fetchImpl: fakeApiP(), now: t0 + 60e3 });
  assert.match(path.basename(s2.album.file), /^20261102-2009-合照-姐姐拍\.png$/);
  assert.match(fs.readFileSync(s2.album.file.replace(/\.png$/, '.md'), 'utf8'), /拍照的人：姐姐（克劳德）/);
  // 自拍里对方也入镜才进；等她醒、没有她、拍她一个人都不进
  let tick = 120e3;
  const sel = (what, kind = 'selfie') => takePhoto({ root: r4, who: 'fish', worksDir: wf, kind, scene: 'x', what }, { fetchImpl: fakeApiP(), now: t0 + (tick += 60e3) });
  assert.match((await sel('凑在床边自拍，姐姐在床上睡着了')).album.file, /自拍-妹妹拍\.png$/);
  assert.equal((await sel('坐在窗台上等姐姐醒，腿上摊着书')).album, null);
  assert.equal((await sel('屋里只有我，没有姐姐在旁边')).album, null);
  assert.equal((await sel('偷拍她睡着，姐姐在床上睡着', 'them')).album, null, '拍对方：画面里只有对方，不算合照');
  assert.equal(fs.readdirSync(adir).filter((n) => n.endsWith('.png')).length, 3);
  // 相册存不进去（共享被一个同名文件占着）不影响照片本身
  const r5 = mkRoot('albumfail');
  fs.rmSync(path.join(r5, '共享'), { recursive: true });
  fs.writeFileSync(path.join(r5, '共享'), 'x');
  const bad = await takePhoto({ root: r5, who: 'fish', worksDir: worksOf(r5, 'fish'), kind: 'together', scene: 'x' }, { fetchImpl: fakeApiP(), now: t0 });
  assert.equal(bad.album, null);
  assert.ok(fs.existsSync(bad.saved.file), '家里那份还是存好了');
  assert.equal(bothInFrame('together', '', 'fish'), true);
  assert.equal(bothInFrame('them', '姐姐在身后', 'fish'), false);
  ok('姐妹情深：合照（和姐妹俩都入镜的自拍）照片 + 记录同时存进共享/姐妹情深/，家里那份照存，存不进去不影响拍照');

  // 相册读取（控制台用）：时间、地点、谁拍谁、旧记录扣掉时钟偏差、取图不许带路径
  fs.mkdirSync(path.join(wf, '照片'), { recursive: true });
  fs.writeFileSync(path.join(wf, '照片', '20261101-2006-自拍.jpg'), jpegOf(720, 1280));
  fs.writeFileSync(path.join(wf, '照片', '20261101-2006-自拍.md'), '# 自拍 2026-11-01 20:06\n\n画面：夜里坐在灯室。\n第二段。\n\n衣服：白毛衣.jpg\n\n在：灯室\n');
  fs.writeFileSync(path.join(wf, '照片', '20261102-1108-拍姐姐.jpg'), pngOf(1584, 2816));
  const album = createPhotoAlbum({ root: r4, worksOf: (w) => (w === 'fish' ? wf : ws), skewMs: () => H3 });
  const own = album.list('fish');
  assert.equal(own.ok, true);
  const old = own.items.find((x) => x.name === '20261101-2006-自拍.jpg');
  assert.deepEqual([old.when, old.whenRaw, old.clockFixed, old.where, old.by, old.subjectText, old.outfit, old.w, old.h], ['2026-11-01 17:06', '2026-11-01 20:06', false, '灯室', 'fish', '妹妹自拍', '白毛衣.jpg', 720, 1280], '旧记录的时间扣掉当时快的 3 小时');
  assert.equal(old.text, '夜里坐在灯室。\n第二段。');
  const noRec = own.items.find((x) => x.name === '20261102-1108-拍姐姐.jpg');
  assert.deepEqual([noRec.subjectText, noRec.when, noRec.hasRecord, noRec.w], ['妹妹拍姐姐', '2026-11-02 08:08', false, 1584], '没有记录文件也列出来，时间从文件名推');
  const shared = album.list('sisters');
  assert.equal(shared.album.name, '姐妹情深');
  assert.equal(shared.items.length, 3);
  const fresh = shared.items.find((x) => x.name === `${stampOf(t0)}-合照-妹妹拍.png`);
  assert.deepEqual([fresh.when, fresh.clockFixed, fresh.by, fresh.subjectText, fresh.where.length > 0, fresh.text], ['2026-11-02 20:08', true, 'fish', '妹妹拍的妹妹和姐姐的合照', true, '并排坐在透镜前，手牵着手'], '新记录已经是真实北京时间，不再扣');
  assert.ok(shared.items[0].when >= shared.items.at(-1).when, '新的在前');
  assert.deepEqual(album.albums().map((a) => [a.key, a.count]), [['sisters', 3], ['fish', 7], ['sister', 1]]);
  assert.equal(album.list('nope').ok, false);
  for (const bad2 of ['../photo.js', '..\\x.png', 'a/b.png', 'C:\\x.png', '20261101-2006-自拍.md', '', '.png', `${'x'.repeat(130)}.png`]) assert.equal(album.imagePath('fish', bad2), null, `不许取：${bad2}`);
  assert.equal(album.imagePath('state', '20261101-2006-自拍.jpg'), null);
  assert.equal(album.imagePath('fish', '没有的.jpg'), null);
  assert.equal(album.imagePath('fish', '20261101-2006-自拍.jpg'), path.join(wf, '照片', '20261101-2006-自拍.jpg'));
  assert.equal(parsePhotoMd('# 合照 2026-11-10 13:47\n\n拍照的人：老大\n画面里：妹妹和姐姐\n').by, 'owner', '老大拍的也认');
  assert.deepEqual(parsePhotoMd('# 合照 2026-11-02 20:40\n\n拍照的人：姐姐（克劳德）\n画面里：妹妹和姐姐\n\n画面：甲\n\n乙\n\n在：灯室\n时钟：已校正\n'), { kind: '合照', when: '2026-11-02 20:40', where: '灯室', what: '甲\n\n乙', outfit: '', by: 'sister', inFrame: '妹妹和姐姐', fixed: true });
  ok('相册读取：三本、新的在前、时间地点谁拍谁、旧记录扣时钟偏差、取图只认这三个文件夹里的 jpg / png');

  // 控制台接口：令牌、列表、取图、页面的 CSP
  const TOK = 'tok-0123456789abcdef';
  const dc = createDaughtersConsole({ data: { album, skew: () => H3, bjDay: () => '' }, live: null, publicDir: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'), isAuthed: (rq, url) => String(url.searchParams.get('token') ?? rq.headers['x-console-token'] ?? '') === TOK, fish: {} });
  const srv = http.createServer(async (rq, rs) => {
    const url = new URL(rq.url, 'http://127.0.0.1');
    const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };
    if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody: async () => ({}), headers: { 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'" } }))) sendJson({ ok: false }, 404);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = async (p, token = TOK) => { const rs = await fetch(`${base}${p}`, { headers: token ? { 'x-console-token': token } : {} }); return { status: rs.status, type: rs.headers.get('content-type'), csp: rs.headers.get('content-security-policy'), buf: Buffer.from(await rs.arrayBuffer()) }; };
  try {
    for (const p of ['/api/daughters/album?album=sisters', `/api/daughters/album-image?album=fish&name=${encodeURIComponent('20261101-2006-自拍.jpg')}`]) {
      assert.equal((await get(p, '')).status, 403, `没带令牌：${p}`);
      assert.equal((await get(p, 'wrong-token-wrong-token')).status, 403, `令牌不对：${p}`);
    }
    const lst = JSON.parse((await get('/api/daughters/album?album=sisters')).buf.toString());
    assert.equal(lst.ok, true);
    assert.equal(lst.items.length, 3);
    assert.equal(JSON.parse((await get('/api/daughters/album')).buf.toString()).album.key, 'sisters', '不带 album 默认姐妹情深');
    assert.equal((await get('/api/daughters/album?album=state')).status, 400);
    const img = await get(`/api/daughters/album-image?album=fish&name=${encodeURIComponent('20261101-2006-自拍.jpg')}`);
    assert.deepEqual([img.status, img.type], [200, 'image/jpeg']);
    assert.deepEqual(img.buf, jpegOf(720, 1280));
    const png = await get(`/api/daughters/album-image?album=sisters&name=${encodeURIComponent(fresh.name)}`);
    assert.deepEqual([png.status, png.type], [200, 'image/png']);
    for (const name of ['../../state/image-api-key.txt', '..%2F..%2Fstate%2Fimage-api-key.txt', 'a%5Cb.jpg', 'x.md']) assert.equal((await get(`/api/daughters/album-image?album=fish&name=${name}`)).status, 404, `取不到：${name}`);
    assert.equal((await get('/api/daughters/album-image?album=fish')).status, 404);
    const page = await get('/home.html');
    assert.equal(page.status, 200);
    assert.match(page.csp, /img-src 'self' blob:/, '家页的照片是带令牌头取来再用 blob 地址显示的，内容安全策略要放行 blob 图片');
    assert.doesNotMatch(page.csp, /script-src[^;]*blob/);
    const html = page.buf.toString('utf8');
    assert.match(html, /\/api\/daughters\/album\?album=/);
    assert.match(html, /album-image\?album=/);
    assert.doesNotMatch(html.slice(html.indexOf('相册（2026-11-02）')), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, '相册这段全用 textContent / 节点写，不拼 HTML');
    assert.doesNotMatch(html.split('\n').find((l) => l.startsWith('const imgUrl')), /token/i, '图片地址里不带令牌');
    // 没接相册（data.album 不在）时给话，不抛错
    const dc2 = createDaughtersConsole({ data: {}, live: null, publicDir: 'x', isAuthed: () => true, fish: {} });
    let out;
    await dc2.handle({ req: { method: 'GET' }, res: {}, url: new URL('http://x/api/daughters/album'), sendJson: (o, s) => { out = [o, s]; }, readBody: async () => ({}) });
    assert.equal(out[0].ok, false);
  } finally { srv.close(); }
  ok('控制台相册接口：没令牌 403、列表 / 取图只读、路径穿越 404、家页放行 blob 图片且不拼 HTML');
}

// ════ 2026-11-18 老大：「合照里面没法把我塞进去」——withDad 老爹也入镜 ════════════════════════════
{
  const { dadNames, DAD_NAME } = await import('../src/photo.js');
  const r9 = mkRoot('dad');
  const w9 = worksOf(r9, 'fish'), s9 = worksOf(r9, 'sister');
  const now9 = Date.UTC(2026, 10, 18, 6, 0);
  // 没放老爹的设定图：好好说，不扣次数
  await assert.rejects(takePhoto({ root: r9, who: 'fish', worksDir: w9, kind: 'together', withDad: true, scene: '客厅' }, { fetchImpl: fakeApiP(), now: now9 }), (e) => e instanceof PhotoError && /老爹的设定图还没放进家里/.test(e.message));
  assert.equal(usedToday(r9, 'fish', now9), 0);
  fs.mkdirSync(path.join(r9, '共享', '家', '老爹'), { recursive: true });
  fs.writeFileSync(path.join(r9, '共享', '家', '老爹', '设定图-全身三视图.jpg'), jpegOf(1000, 866));

  // 全家福：三张设定图（妹妹、姐姐、老爹），提示词里三个人、最多六只手；「老爹」换成黑发青年；存进姐妹情深叫全家福
  const a = await takePhoto({ root: r9, who: 'fish', worksDir: w9, otherWorksDir: s9, kind: 'together', withDad: true, scene: '圆客厅火边', what: '满月这天，老爹站在我和姐姐中间，两只手搭在我们肩上' }, { fetchImpl: fakeApiP(), now: now9 });
  const p = sentP.body.prompt;
  assert.equal(sentP.body.image.length, 3, '妹妹、姐姐、老爹三张设定图');
  assert.match(sentP.body.image[2], /^data:image\/jpeg;base64,/);
  assert.match(p, /图3是黑发青年的设定图/);
  assert.match(p, /画她们俩和黑发青年三个人的一张合照，三个人的长相/);
  assert.match(p, /画面里正好三个人，蓝发女孩、橘发女孩和黑发青年，没有第四个人。[^\n]*最多6只手/);
  assert.match(p, /黑发青年：成年男性[^\n]*不是中年大叔/);
  // 11-18 姐姐那张全家福老爹的脸画成了真人：画风后面单独压一遍他的脸；她自己要写实（real）就不压
  assert.match(p, /画风：[\s\S]*黑发青年的脸（跟女孩们一样要紧）：[^\n]*不能女孩是动画、他是真人/);
  assert.doesNotMatch(buildPrompt({ who: 'fish', kind: 'together', withDad: true, style: 'real' }), /黑发青年的脸（/);
  assert.match(p, /黑发青年站在我和橘发女孩中间/, '她写的「老爹」「姐姐」都换了');
  assert.doesNotMatch(p, /老爹|爸爸/);
  assert.equal(a.title, '全家福');
  assert.match(path.basename(a.saved.file), /-全家福\.png$/);
  assert.ok(a.album && /-全家福-妹妹拍\.png$/.test(a.album.file), '全家福也存进姐妹情深');
  assert.match(fs.readFileSync(a.album.file.replace(/\.png$/, '.md'), 'utf8'), /画面里：妹妹和姐姐，还有老爹/);

  // 衣柜的衣服图排在老爹后面：图几要对得上
  const p2 = buildPrompt({ who: 'fish', kind: 'together', withDad: true, outfits: [{ who: 'fish' }] });
  assert.match(p2, /图4是蓝发女孩这次想穿的衣服/);
  assert.match(p2, /衣柜里的衣服只给女孩们穿/);
  // 她跟老爹自拍：两个人、四只手，图2是老爹；她自己定的叫法也换
  const p3 = buildPrompt({ who: 'sister', kind: 'selfie', withDad: true, what: '我跟爹爹在厨房，爹爹在我身后探头', dadCalls: ['爹爹'] });
  assert.match(p3, /图2是黑发青年的设定图/);
  assert.match(p3, /画她和黑发青年的一张手机自拍/);
  assert.match(p3, /画面里正好两个人，橘发女孩和黑发青年，没有第三个人。[^\n]*最多4只手/);
  assert.match(p3, /我跟黑发青年在厨房，黑发青年在我身后探头/);
  // 拍对方和老爹：拍的人不在画面里
  const p4 = buildPrompt({ who: 'fish', kind: 'them', withDad: true });
  assert.match(p4, /这是蓝发女孩拿手机拍的橘发女孩和黑发青年，画面里只有他们俩/);
  assert.match(p4, /拍照的人不在画面里/);
  assert.doesNotMatch(p4, /第一人称自拍/);
  // 不带老爹时不提他（跟改之前一字不差，上线前另用旧版 photo.js 对照过）
  for (const kind of ['selfie', 'together', 'them']) assert.doesNotMatch(buildPrompt({ who: 'fish', kind, what: '老爹在旁边' }), /黑发青年/, '没写 withDad 不提老爹');
  assert.equal(dadNames('老爸和爸爸，还有老大', []), `${DAD_NAME}和${DAD_NAME}，还有${DAD_NAME}`);
  // 相册说明认得新名字
  const alb = createPhotoAlbum({ root: r9, worksOf: (w) => (w === 'fish' ? w9 : s9) });
  const fishList = alb.list('fish');
  assert.equal(fishList.items?.[0]?.kind ?? fishList[0]?.kind, '全家福', JSON.stringify(fishList).slice(0, 300));
  assert.match(JSON.stringify(alb.list('sisters')), /妹妹拍的全家福/);
}
ok('老爹入镜：全家福三张设定图六只手、和老爹自拍、拍她和老爹；叫法换成黑发青年；没放图好好说；不带时不变');

// 2026-11-30 老大：妹妹新拍的照片「拟人化又过高了」——她写了「iPhone 随手拍的质感」，模型往真人照片画；合照那句还漏着「妹妹举着手机拍」
{
  assert.equal(realWords('色彩干净。iPhone 随手拍的质感。'), '色彩干净。随手拍的感觉。');
  assert.equal(realWords('用 iPhone 15 Pro 拍的'), '随手拍的感觉');
  assert.equal(realWords('手机原相机的效果'), '手机原相机的效果', '手机原相机不误伤（画风那行本来就这么写）');
  assert.ok(!/真人|写实的质感|iPhone/.test(realWords('写实的质感，像真人照片，iPhone 拍的')));
  const p = buildPrompt({ who: 'fish', kind: 'together', what: '我和姐姐并排站着。iPhone 随手拍的质感。', both: true, outfits: [] });
  assert.ok(!/iPhone/.test(p), '她写的 iPhone 不进提示词');
  assert.ok(!/妹妹举着手机拍|姐姐举着手机拍/.test(p), '合照不再说妹妹 / 姐姐举着手机');
  assert.match(p, /蓝发女孩伸长胳膊自拍/);
  assert.match(p, /不要画成真人脸/, '压脸的那句还在');
}
ok('她写的「iPhone 拍的质感」「写实」「真人」换成随手拍的感觉；合照那句改成发色叫法、伸长胳膊');

console.log(`全部通过：${passed} 组`);
