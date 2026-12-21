// 2026-12-16 三妹白珑接进拍照和姐妹情深：谁在画面里（castOf）、她的设定图、提示词、额度按人、相册（两人以上同框、三人全家福）、
// 通知（同框的其他人每人一条；白珑记进她的当下 + 留言箱）、控制台相册认得她、她在家里用 do photo 拍照。
// 全在临时目录里，生图接口是假的（不联网、不花额度）；当下、留言都注入临时文件，不碰线上数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { takePhoto, castOf, castNames, usedToday, PhotoError } from '../src/photo.js';
import { noticeInFrame, noticeTogetherPhoto } from '../src/photo-notice.js';
import { createPhotoAlbum, parsePhotoMd } from '../src/photo-album.js';
import { createNowFacts } from '../src/now-facts.js';
import { runHomeActs, HOME_ACT_TOOLS } from '../sanmei/home-acts.mjs';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-sanmei-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(16)]);
const KEY = 'test-key-sanmei-0000';

function mkRoot(name, { sanmeiRef = true } = {}) {
  const r = path.join(tmp, name);
  fs.mkdirSync(path.join(r, 'state'), { recursive: true });
  fs.mkdirSync(path.join(r, '家', '小鲸鱼', '形象图'), { recursive: true });
  fs.mkdirSync(path.join(r, 'sister', 'home', '人设'), { recursive: true });
  fs.mkdirSync(path.join(r, 'sanmei', 'assets'), { recursive: true });
  fs.mkdirSync(path.join(r, '共享', '家'), { recursive: true });
  fs.writeFileSync(path.join(r, '家', '小鲸鱼', '形象图', 'sheet-top.png'), PNG);
  fs.writeFileSync(path.join(r, 'sister', 'home', '人设', '设定图-全身三视图.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]));

  if (sanmeiRef) fs.writeFileSync(path.join(r, 'sanmei', 'assets', 'three-view.webp'), WEBP);

  fs.writeFileSync(path.join(r, 'state', 'image-api-key.txt'), `${KEY}\n`);

  return r;
}

const works = (r, who) => { const d = path.join(r, { fish: '家/小鲸鱼/脑子', sister: 'sister/home/脑子', sanmei: 'sanmei/home/脑子' }[who], '作品'); fs.mkdirSync(d, { recursive: true });

 return d; };

let sent = null;
let calls = 0;
const fakeApi = async (url, init) => { calls++; sent = JSON.parse(init.body);

 return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }) }; };

const T0 = Date.UTC(2026, 11, 16, 4, 0); // 北京 12-16 12:00
const mimes = () => sent.image.map((d) => d.slice(5, d.indexOf(';')));

try {
  // ── 1. 谁在画面里 ──
  assert.deepEqual(castOf({ who: 'fish', kind: 'together', what: '并排坐在透镜前' }), ['fish', 'sister'], '没写三妹：跟以前一样两个人');
  assert.deepEqual(castOf({ who: 'fish', kind: 'together', what: '我、姐姐和三妹挤在沙发上' }), ['fish', 'sister', 'sanmei']);
  assert.deepEqual(castOf({ who: 'sister', kind: 'together', what: '和白珑在灯室' }), ['fish', 'sister', 'sanmei'], '合照=姐妹俩 + 写到的三妹');
  assert.deepEqual(castOf({ who: 'fish', kind: 'together', what: '拍给三妹看' }), ['fish', 'sister'], '「拍给三妹看」不算她入镜');
  assert.deepEqual(castOf({ who: 'fish', kind: 'together', what: '等三妹回来再拍' }), ['fish', 'sister']);
  assert.deepEqual(castOf({ who: 'sister', kind: 'them', what: '偷拍三妹在看书' }), ['sanmei'], '拍对方只写了三妹：只拍她');
  assert.deepEqual(castOf({ who: 'sister', kind: 'them', what: '拍妹妹给三妹梳头' }), ['fish', 'sanmei']);
  assert.deepEqual(castOf({ who: 'fish', kind: 'them', what: '趁姐姐睡着拍' }), ['sister'], '没写三妹：拍对方还是对方');
  assert.deepEqual(castOf({ who: 'fish', kind: 'selfie', what: '凑在床边自拍，三妹在床上睡着了' }), ['fish', 'sanmei']);
  assert.deepEqual(castOf({ who: 'fish', kind: 'selfie', what: '一个人在等三妹' }), ['fish']);
  assert.deepEqual(castOf({ who: 'sanmei', kind: 'together', what: '' }), ['fish', 'sister', 'sanmei'], '白珑合照谁都没写：三个人');
  assert.deepEqual(castOf({ who: 'sanmei', kind: 'together', what: '和二姐在看鱼间' }), ['fish', 'sanmei']);
  assert.deepEqual(castOf({ who: 'sanmei', kind: 'them', what: '拍大姐在守灯' }), ['sister']);
  assert.deepEqual(castOf({ who: 'sanmei', kind: 'them', what: '拍两个姐姐在厨房' }), ['fish', 'sister']);
  assert.deepEqual(castOf({ who: 'sanmei', kind: 'them', what: '拍窗外的海' }), []);
  assert.deepEqual(castOf({ who: 'sanmei', kind: 'selfie', what: '自拍，二姐在身后睡着' }), ['fish', 'sanmei']);
  assert.equal(castNames('大姐和二姐、白珑', 'fish'), '橘发女孩和蓝发女孩、银发女孩');
  assert.equal(castNames('两个姐姐', 'sanmei'), '橘发女孩和蓝发女孩');
  ok('castOf：姐姐们写到三妹就加她；白珑合照不写就是三个人；「拍给 / 等」不算入镜');

  // ── 2. 白珑自拍：她的三视图、银发女孩、龙尾那句；额度按她自己记 ──
  const r = mkRoot('a');
  const ws = works(r, 'sanmei');
  const a = await takePhoto({ root: r, who: 'sanmei', worksDir: ws, scene: '二楼我的屋', what: '我坐在窗边，三妹本人比个耶，大姐不在' }, { fetchImpl: fakeApi, now: T0 });
  assert.deepEqual(mimes(), ['image/webp'], '只喂她自己的三视图（webp）');
  assert.match(sent.prompt, /^图1是银发女孩的设定图（全身三视图和脸；白龙女孩，银白色长卷发/);
  assert.match(sent.prompt, /龙角/);
  assert.match(sent.prompt, /尾巴和翅膀：银发女孩只有一条带鳞的白色龙尾/);
  assert.match(sent.prompt, /人数与手：画面里正好一个人（银发女孩），没有第二个人/);
  // 12-17 她自己拍的只留必要的：不套自拍视角、默认画风、时间、自动场景
  assert.doesNotMatch(sent.prompt, /第一人称自拍|画风：|时间与天色|三维布局示意图/);
  assert.match(sent.prompt, /脸：照设定图的二次元动漫画法画/);
  assert.match(sent.prompt, /场景：二楼我的屋\n画面（画面里的「我」就是银发女孩）：我坐在窗边/);
  assert.match(sent.prompt, /体型：成年女性，头身比照全身三视图，不是 Q 版/);
  assert.doesNotMatch(sent.prompt, /三妹|白珑|妹妹|姐姐|大姐/, '给模型的话里不叫三妹 / 白珑 / 姐姐');
  assert.doesNotMatch(sent.prompt, /蓝发女孩只有一条鲸鱼尾巴/, '画面里没有二姐，不说鲸鱼尾巴');
  assert.equal(a.album, null, '一个人的自拍不进姐妹情深');
  assert.equal(a.title, '自拍');
  assert.ok(a.saved.file.startsWith(path.join(ws, '照片')) && fs.existsSync(a.saved.file.replace(/\.png$/, '.md')));
  assert.equal(usedToday(r, 'sanmei', T0), 1);
  assert.equal(usedToday(r, 'fish', T0), 0, '额度按人记，不占姐姐们的');
  ok('白珑自拍：三视图、银发女孩、龙角龙尾、称呼不漏给模型、存进她的作品/照片、额度只记她');

  // ── 3. 白珑的合照：三个人 = 全家福，存进姐妹情深 ──
  const b = await takePhoto({ root: r, who: 'sanmei', worksDir: ws, kind: 'together', scene: '客厅', what: '我们仨挤在沙发上，二姐抱着我的尾巴，大姐在旁边笑' }, { fetchImpl: fakeApi, now: T0 + 60e3 });
  assert.deepEqual(mimes(), ['image/png', 'image/jpeg', 'image/webp'], '图1二姐、图2大姐、图3白珑');
  assert.match(sent.prompt, /图1是蓝发女孩的设定图[^\n]*图2是橘发女孩的设定图[^\n]*图3是银发女孩的设定图/);
  assert.match(sent.prompt, /这是蓝发女孩、橘发女孩和银发女孩的合照/);
  assert.match(sent.prompt, /不要画混：鲸鱼耳朵、鲸鱼尾巴、女仆头饰只有蓝发女孩有；菊花发饰[^\n]*；龙角、尖耳朵、龙翼、白色龙尾、白色结扣花发饰只有银发女孩有/);
  assert.doesNotMatch(sent.prompt, /呆毛、鲸鱼耳朵/, '白珑头顶也有呆毛，不说呆毛只有蓝发女孩有');
  assert.match(sent.prompt, /体型：都是成年女性/);
  assert.match(sent.prompt, /画面里正好三个人（蓝发女孩、橘发女孩和银发女孩），没有第四个人；每人恰好两只手/);
  assert.match(sent.prompt, /蓝发女孩抱着我的尾巴，橘发女孩在旁边笑/, '她写的二姐、大姐换成发色叫法');
  assert.match(sent.prompt, /蓝发女孩只有一条鲸鱼尾巴/);
  assert.equal(b.title, '全家福');
  assert.match(path.basename(b.album.file), /-全家福-三妹拍\.png$/);
  assert.deepEqual(b.album.inFrame, ['fish', 'sister', 'sanmei']);
  const bmd = fs.readFileSync(b.album.file.replace(/\.png$/, '.md'), 'utf8');
  assert.match(bmd, /^# 全家福 2026-12-16 12:01\n\n拍照的人：三妹（白珑）\n画面里：妹妹、姐姐和三妹\n\n画面：/);
  ok('白珑的合照：三张设定图按二姐、大姐、她排，三个人六只手，各自独有的东西不画混，叫全家福进姐妹情深');

  // ── 4. 白珑拍对方：两个姐姐 = 合照进相册；没写拍谁不拍、不扣次数 ──
  const c = await takePhoto({ root: r, who: 'sanmei', worksDir: ws, kind: 'them', scene: '厨房', what: '拍大姐和二姐一起做饭' }, { fetchImpl: fakeApi, now: T0 + 120e3 });
  assert.deepEqual(mimes(), ['image/png', 'image/jpeg']);
  assert.match(sent.prompt, /这是银发女孩拍的蓝发女孩和橘发女孩，拍的人不在画面里/);
  assert.doesNotMatch(sent.prompt, /第一人称自拍/);
  assert.equal(c.title, '拍二姐和大姐');
  assert.match(path.basename(c.album.file), /-合照-三妹拍\.png$/);
  const before = calls;
  await assert.rejects(takePhoto({ root: r, who: 'sanmei', worksDir: ws, kind: 'them', scene: 'x', what: '拍窗外' }, { fetchImpl: fakeApi, now: T0 }), (e) => e instanceof PhotoError && /拍谁写在 what 里/.test(e.message));
  assert.equal(calls, before, '没调接口');
  assert.equal(usedToday(r, 'sanmei', T0), 3, '没拍成不扣');
  ok('白珑拍两个姐姐：两张设定图、拍的人不入镜、两人同框进相册；没写拍谁好好说、不扣次数');

  // ── 5. 姐姐们写到三妹：带上她；没写时跟以前一字不差 ──
  const wf = works(r, 'fish'), wsis = works(r, 'sister');
  const d = await takePhoto({ root: r, who: 'fish', worksDir: wf, otherWorksDir: wsis, kind: 'together', scene: '灯室', what: '我和姐姐、三妹并排坐在透镜前' }, { fetchImpl: fakeApi, now: T0 + 180e3 });
  assert.equal(sent.image.length, 3);
  assert.match(sent.prompt, /我和橘发女孩、银发女孩并排坐在透镜前/);
  assert.match(sent.prompt, /蓝发女孩伸长胳膊自拍/);
  assert.equal(d.title, '全家福');
  assert.match(path.basename(d.album.file), /-全家福-妹妹拍\.png$/);
  const e = await takePhoto({ root: r, who: 'sister', worksDir: wsis, kind: 'them', scene: '读书层', what: '偷拍三妹趴在书上睡着' }, { fetchImpl: fakeApi, now: T0 + 240e3 });
  assert.deepEqual(mimes(), ['image/webp']);
  assert.match(sent.prompt, /这是橘发女孩拿手机拍的银发女孩，画面里只有银发女孩，看不到拍的人/);
  assert.equal(e.title, '拍三妹');
  assert.equal(e.album, null, '只拍了三妹一个人，不进相册');
  const f = await takePhoto({ root: r, who: 'fish', worksDir: wf, kind: 'together', scene: '灯室', what: '并排坐在透镜前，手牵着手' }, { fetchImpl: fakeApi, now: T0 + 300e3 });
  assert.equal(sent.image.length, 2);
  assert.match(sent.prompt, /呆毛、鲸鱼耳朵、鲸鱼尾巴、女仆头饰只有蓝发女孩有/, '没有三妹：还是原来那句');
  assert.doesNotMatch(sent.prompt, /银发女孩/);
  assert.equal(f.title, '合照');
  assert.deepEqual(f.album.inFrame, ['fish', 'sister']);
  assert.match(fs.readFileSync(f.album.file.replace(/\.png$/, '.md'), 'utf8'), /画面里：妹妹和姐姐\n/);
  ok('姐姐们：写到三妹就带她的三视图（合照成全家福、拍三妹一人不进相册）；没写三妹时提示词和相册记录跟以前一样');

  // ── 6. 三视图不在、每天上限 ──
  const r2 = mkRoot('b', { sanmeiRef: false });
  await assert.rejects(takePhoto({ root: r2, who: 'sanmei', worksDir: works(r2, 'sanmei'), scene: 'x' }, { fetchImpl: fakeApi, now: T0 }), (er) => er instanceof PhotoError && /三妹的设定图还没放进家里/.test(er.message));
  await assert.rejects(takePhoto({ root: r2, who: 'fish', worksDir: works(r2, 'fish'), kind: 'together', scene: 'x', what: '和三妹一起' }, { fetchImpl: fakeApi, now: T0 }), /三妹的设定图还没放进家里/);
  assert.equal(usedToday(r2, 'sanmei', T0) + usedToday(r2, 'fish', T0), 0);

  for (let i = usedToday(r, 'sanmei', T0); i < 6; i++) await takePhoto({ root: r, who: 'sanmei', worksDir: ws, scene: 'x' }, { fetchImpl: fakeApi, now: T0 + 400e3 + i * 60e3 });

  await assert.rejects(takePhoto({ root: r, who: 'sanmei', worksDir: ws, scene: 'x' }, { fetchImpl: fakeApi, now: T0 }), /今天已经拍了 6 张/);
  ok('三视图不在好好说、不扣次数；白珑每天也是 6 张');

  // ── 7. 通知：同框的其他人每人一条；白珑记当下 + 留言箱 ──
  const nowFiles = { fish: path.join(tmp, 'n', 'fish.json'), sister: path.join(tmp, 'n', 'sister.json'), sanmei: path.join(tmp, 'n', 'sanmei.json') };
  const inboxFile = path.join(tmp, 'n', '留言.jsonl');
  const ids = { ownerId: '111', siblingId: '222', sanmeiId: '333', houseIds: ['444'], groupNames: {} };
  const out = noticeInFrame({ root: r, who: 'sister', album: d.album, what: '三个人并排坐在透镜前', key: 'private:333', ids, nowFiles, inboxFile, now: 1000 });
  assert.deepEqual(out.map((x) => x.viewer), ['fish', 'sanmei'], '拍的人自己不记');
  assert.match(out[0].fact.text, /^姐姐拍了张全家福，画面是「三个人并排坐在透镜前」；私聊发给了三妹。图在 共享\/姐妹情深\/.+（想看用 eyes_look/);
  assert.match(out[1].fact.text, /^大姐拍了张全家福，画面是「三个人并排坐在透镜前」；私聊发给了你。存进家里的相册「姐妹情深」了。$/);
  assert.doesNotMatch(out[1].fact.text, /eyes_look/, '她没有 eyes_look');
  assert.equal(createNowFacts(nowFiles.sanmei).valid(2000).length, 1, '白珑的当下也记了');
  const inbox = fs.readFileSync(inboxFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].from, '家里');
  assert.equal(inbox[0].text, out[1].fact.text);
  noticeInFrame({ root: r, who: 'sister', album: d.album, what: '三个人并排坐在透镜前', key: 'private:333', ids, nowFiles, inboxFile, now: 1500 });
  assert.equal(fs.readFileSync(inboxFile, 'utf8').trim().split('\n').length, 1, '同一句不重复留');
  // 白珑拍两个姐姐：两个姐姐各一条，称呼按看的人
  const nf2 = { fish: path.join(tmp, 'n2', 'fish.json'), sister: path.join(tmp, 'n2', 'sister.json'), sanmei: path.join(tmp, 'n2', 'sanmei.json') };
  const out2 = noticeInFrame({ root: r, who: 'sanmei', album: c.album, key: 'group:444', ids: { ownerId: '111', residentIds: { fish: '222', sister: '555' }, houseIds: ['444'] }, nowFiles: nf2, inboxFile: path.join(tmp, 'n2', 'x.jsonl'), now: 1000 });
  assert.deepEqual(out2.map((x) => [x.viewer, x.fact.text.split('；')[0]]), [['fish', '三妹拍了张你和姐姐的合照'], ['sister', '三妹拍了张你和妹妹的合照']]);
  assert.ok(out2.every((x) => x.fact.text.includes('发在小房子里')));
  assert.ok(!fs.existsSync(path.join(tmp, 'n2', 'x.jsonl')), '白珑自己拍的不给她自己留言');
  // 老的两人合照（album 没写 inFrame）、noticeTogetherPhoto 照旧只回另一个人那条
  const legacy = noticeTogetherPhoto({ root: r, who: 'fish', album: { file: f.album.file }, key: '', ids: { siblingId: '222' }, nowFile: path.join(tmp, 'n3', 'sister.json'), now: 1000 });
  assert.match(legacy.text, /^妹妹拍了张你俩的合照/);
  // 白珑留言里私聊老大的标一句
  const nf4 = { fish: path.join(tmp, 'n4', 'f.json'), sanmei: path.join(tmp, 'n4', 's.json') };
  noticeInFrame({ root: r, who: 'fish', album: { file: path.join(r, '共享', '姐妹情深', 'z-合照-妹妹拍.png'), inFrame: ['fish', 'sanmei'] }, key: 'private:111', ids, nowFiles: nf4, inboxFile: path.join(tmp, 'n4', 'in.jsonl'), now: 1000 });
  assert.match(fs.readFileSync(path.join(tmp, 'n4', 'in.jsonl'), 'utf8'), /二姐拍了张你俩的合照；私聊发给了老大。存进家里的相册「姐妹情深」了。（私聊那边的事）/);
  ok('通知：同框的其他人每人一条、称呼按看的人、私聊发给谁说清楚；白珑记当下也进留言箱（不重复、私聊标一句）；老写法照旧');

  // ── 8. 控制台相册：认得三妹拍的、画面里有三妹的；includeSanmei 才列她那本 ──
  assert.equal(parsePhotoMd('# 合照 2026-12-16 12:01\n\n拍照的人：三妹（白珑）\n画面里：妹妹和姐姐\n').by, 'sanmei');
  const album = createPhotoAlbum({ root: r, worksOf: (w) => works(r, w) });
  assert.deepEqual(album.albums().map((x) => x.key), ['sisters', 'fish', 'sister'], '默认还是三本（控制台那边定了再开）');
  const shared = album.list('sisters').items;
  const fam = shared.find((x) => x.name === path.basename(b.album.file));
  assert.deepEqual([fam.by, fam.byName, fam.subjectText], ['sanmei', '三妹', '三妹拍的全家福']);
  const two = shared.find((x) => x.name === path.basename(c.album.file));
  assert.equal(two.subjectText, '三妹拍的妹妹和姐姐的合照');
  const album4 = createPhotoAlbum({ root: r, worksOf: (w) => works(r, w), includeSanmei: true });
  assert.deepEqual(album4.albums().map((x) => [x.key, x.name]).at(-1), ['sanmei', '白珑的照片']);
  const mine = album4.list('sanmei');
  assert.equal(mine.ok, true);
  assert.ok(mine.items.some((x) => x.subjectText === '三妹拍二姐和大姐'), JSON.stringify(mine.items.map((x) => x.subjectText)));
  assert.ok(album4.imagePath('sanmei', path.basename(a.saved.file)));
  assert.equal(album.imagePath('sanmei', path.basename(a.saved.file)), null, '没开 includeSanmei 取不到她那本');
  ok('相册读取：三妹拍的、三人全家福、拍大姐和二姐都念得对；includeSanmei 才多一本「白珑的照片」');

  // ── 9. 她在家里写 do photo ──
  assert.ok(HOME_ACT_TOOLS.includes('photo'));
  const schema = JSON.parse(fs.readFileSync(new URL('../sanmei/reply-schema.json', import.meta.url), 'utf8'));
  assert.equal(schema.properties.do.items.properties.tool.type, 'string', 'reply-schema 的 tool 是字符串（2026-12-16 接上全部工具后不再是枚举，photo 照样认）');
  const r3 = mkRoot('c');
  const nf9 = { fish: path.join(tmp, 'n9', 'f.json'), sister: path.join(tmp, 'n9', 's.json'), sanmei: path.join(tmp, 'n9', 'm.json') };
  const deps = {
    takePhoto: (args, opts) => takePhoto(args, { ...opts, fetchImpl: fakeApi, now: T0 }),
    notice: (x) => noticeTogetherPhoto({ ...x, nowFiles: nf9, inboxFile: path.join(tmp, 'n9', 'in.jsonl') })
  };
  const [p1] = await runHomeActs([{ tool: 'photo', args: JSON.stringify({ kind: 'together', scene: '客厅', what: '和两个姐姐挤在一起' }) }], { root: r3, place: 'group:444', houseIds: ['444'], deps });
  assert.equal(p1.ok, true, p1.text);
  assert.match(p1.text, /^拍好了，存在 作品\/照片\/\d{8}-\d{4}-全家福\.png；今天还能拍 5 张。跟姐姐同框，也存进了家里的相册「姐妹情深」（[^）]+-全家福-三妹拍\.png）/);
  assert.match(p1.text, /发照片的路还没接好（send_image 只能发那几张人设图/, '没接发图：说清楚只存着');
  assert.equal(createNowFacts(nf9.fish).valid(T0).length + createNowFacts(nf9.sister).valid(T0).length, 2, '两个姐姐各记一条');
  assert.equal(usedToday(r3, 'sanmei', T0), 1);
  // 接了发图：发到这里，通知里写发在小房子
  const got = [];
  const [p2] = await runHomeActs([{ tool: 'photo', args: '{"what":"自拍，比个耶"}' }], { root: r3, place: 'group:444', houseIds: ['444'], deps, sendImage: async (k, buf) => { got.push([k, buf.length]); } });
  assert.match(p2.text, /已经发到这里了。$/);
  assert.deepEqual(got, [['group:444', PNG.length]]);
  // 在别人的群里不下网上的衣服图；拍对方没写拍谁、出错不抛出去
  const [p3, p4] = await runHomeActs([{ tool: 'photo', args: '{"outfitUrl":"https://example.com/a.png"}' }, { tool: 'photo', args: '{"kind":"them","what":"拍海"}' }], { root: r3, place: 'group:999', houseIds: ['444'], deps });
  assert.match(p3.text, /在别人的群里不从网上下衣服图/);
  assert.equal(p4.ok, false);
  assert.match(p4.text, /拍谁写在 what 里/);
  assert.doesNotMatch(p4.text, /draw_picture/);
  assert.equal(usedToday(r3, 'sanmei', T0), 2);
  ok('do photo：调同一个 takePhoto（who=sanmei）、结果写清存在哪、进相册通知姐姐们、没接发图就说只存着、接了就发到这里、群里不下网图');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`全部通过：${passed} 组`);
