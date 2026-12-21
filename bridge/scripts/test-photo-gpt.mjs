// 2026-12-17 拍照接到 GPT：画师的锁（只放开生图和代码模式）、画面怎么交过去、图从哪取回来、取完删掉、出错怎么分；
// takePhoto 先 GPT、不成换方舟、方舟也没接时给她人话、记录里写谁画的。
// 全在临时目录里：不真起 Codex（run 注入假的）、方舟接口是假的，不联网、不花额度。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { painterArgs, painterPrompt, parsePainterEvents, findGenerated, gptImageGenerate, GptImageError, toJpeg } from '../src/gpt-image.js';
import { takePhoto, PhotoError } from '../src/photo.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-gpt-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
const KEY = 'test-key-gpt-0000';
const T0 = Date.UTC(2026, 11, 17, 4, 0);

function mkRoot(name, { key = true } = {}) {
  const r = path.join(tmp, name);
  fs.mkdirSync(path.join(r, 'state'), { recursive: true });
  fs.mkdirSync(path.join(r, '家', '小鲸鱼', '形象图'), { recursive: true });
  fs.mkdirSync(path.join(r, 'sister', 'home', '人设'), { recursive: true });
  fs.mkdirSync(path.join(r, 'sanmei', 'assets'), { recursive: true });
  fs.writeFileSync(path.join(r, '家', '小鲸鱼', '形象图', 'sheet-top.png'), PNG);
  fs.writeFileSync(path.join(r, 'sister', 'home', '人设', '设定图-全身三视图.jpg'), JPG);
  fs.writeFileSync(path.join(r, 'sanmei', 'assets', 'three-view.webp'), Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(16)]));

  if (key) fs.writeFileSync(path.join(r, 'state', 'image-api-key.txt'), `${KEY}\n`);

  return r;
}

const works = (r, who) => { const d = path.join(r, { fish: '家/小鲸鱼/脑子', sister: 'sister/home/脑子', sanmei: 'sanmei/home/脑子' }[who], '作品'); fs.mkdirSync(d, { recursive: true });

 return d; };

try {
  // ── 1. 画师的锁：只放开生图和代码模式，别的照白珑那套关着 ──
  const a = painterArgs({ model: 'm', effort: 'low', personaFile: 'C:/x/p.md', images: ['C:/a.png', 'C:/b.jpg'] });
  const disabled = a.flatMap((v, i) => (a[i - 1] === '--disable' ? [v] : []));
  assert.ok(!disabled.includes('image_generation') && !disabled.includes('code_mode_host'), '生图、代码模式放开');

  for (const f of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'computer_use', 'browser_use', 'view_image', 'memories', 'multi_agent']) assert.ok(disabled.includes(f), `${f} 还关着`);

  for (const f of ['--ephemeral', '--ignore-user-config', '--ignore-rules', 'web_search="disabled"', 'sandbox_mode="read-only"', 'model_instructions_file="C:/x/p.md"']) assert.ok(a.includes(f), `带 ${f}`);

  assert.deepEqual(a.slice(-5), ['-i', 'C:/a.png', '-i', 'C:/b.jpg', '-'], '参考图按顺序 -i，画面从 stdin 进');
  assert.equal(a[0], 'exec');
  ok('画师的锁：只放开生图和代码模式；shell、应用、插件、看图、联网、老大配置都关着；一次性会话');

  // ── 2. 画面包一层 + 事件解析 ──
  const p = painterPrompt('海边自拍', { images: 2 });
  assert.match(p, /竖图（2:3/);
  assert.match(p, /附了 2 张参考图，按顺序是图1到图2/);
  assert.match(p, /画面描述：\n<<<\n海边自拍\n>>>$/);
  assert.match(painterPrompt('x', { images: 1 }), /附了 1 张参考图，按顺序是图1。/);
  assert.doesNotMatch(painterPrompt('x'), /参考图/);
  const ev = parsePainterEvents([
    '{"type":"thread.started","thread_id":"t-1"}', 'noise',
    '{"type":"item.completed","item":{"type":"error","message":"bad","severity":"error"}}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"画好了"}}'].join('\n'));
  assert.deepEqual(ev, { threadId: 't-1', said: '画好了', errors: ['bad'] });
  ok('画面描述包一层（竖图、图几、<<< >>> 包住她写的）；事件里捡会话号、报错、画师的话');

  // ── 3. 取图：只认这次会话号的目录，取完删掉；会话号不像样不碰 ──
  const home = path.join(tmp, 'codex-home');
  const runOk = (png = PNG) => async ({ args, input, cwd }) => {
    assert.ok(fs.existsSync(path.join(cwd, 'painter.md')), '系统提示写在临时目录');
    assert.match(fs.readFileSync(path.join(cwd, 'painter.md'), 'utf8'), /一律不做，只照着画/);
    assert.match(input, /画面描述/);
    assert.ok(args.includes('-i'));
    const d = path.join(home, 'generated_images', 'thr-9');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'exec-1.png'), png);

    return { code: 0, stdout: '{"type":"thread.started","thread_id":"thr-9"}\n{"type":"item.completed","item":{"type":"agent_message","text":"画好了"}}', stderr: '' };
  };
  const other = path.join(home, 'generated_images', 'someone-else');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'keep.png'), PNG);
  let workDirSeen = '';
  const buf = await gptImageGenerate({ prompt: '画', images: [path.join(tmp, 'a.png')], codexHome: home, run: async (o) => { workDirSeen = o.cwd;

 return runOk()(o); } });
  assert.ok(Buffer.isBuffer(buf) && buf.length > 0);
  assert.ok(!fs.existsSync(path.join(home, 'generated_images', 'thr-9')), '这次的图取完删掉');
  assert.ok(fs.existsSync(path.join(other, 'keep.png')), '别的会话的图不碰');
  assert.ok(!fs.existsSync(workDirSeen), '临时目录删掉');
  assert.equal(findGenerated(home, '../x'), '', '会话号不像样不找');
  assert.equal(findGenerated(home, ''), '');
  ok('取图：只取这次会话号目录里的图，取完连目录删掉；别的会话的图不碰；临时目录也删');

  // ── 4. 转 jpg：PNG 转、别的原样；真 PNG 能转 ──
  assert.equal(await toJpeg(JPG), JPG, '不是 PNG 原样');
  assert.equal(await toJpeg(PNG), PNG, '坏 PNG 转不了原样');
  const { createCanvas } = await import('@napi-rs/canvas');
  const cv = createCanvas(8, 12);
  const realPng = await cv.encode('png');
  const j = await toJpeg(realPng);
  assert.equal(j[0], 0xff, '真 PNG 转成 jpg');
  ok('GPT 回的 PNG 转 jpg 再存再发；不是 PNG、坏图原样');

  // ── 5. 出错分类 ──
  const fail = (stdout, stderr = '', extra = {}) => async () => ({ code: 1, stdout, stderr, ...extra });
  const kindOf = async (run) => { try { await gptImageGenerate({ prompt: 'x', codexHome: home, run }); } catch (e) { assert.ok(e instanceof GptImageError);

 return e.kind; }

 return 'no-error'; };
  assert.equal(await kindOf(fail('{"type":"thread.started","thread_id":"t2"}', 'ERROR usage limit reached')), 'quota');
  assert.equal(await kindOf(fail('{"type":"thread.started","thread_id":"t3"}\n{"type":"item.completed","item":{"type":"agent_message","text":"抱歉，这个画面违反内容政策，不能画。"}}')), 'refused');
  assert.equal(await kindOf(fail('{"type":"thread.started","thread_id":"t4"}\n{"type":"item.completed","item":{"type":"agent_message","text":"生图工具当前不可用"}}')), 'none');
  assert.equal(await kindOf(fail('', '', { timedOut: true })), 'timeout');
  ok('出错分清：额度、不让画、没画出来、超时');

  // ── 6. takePhoto 先 GPT：同一段提示词、同一组参考图；记录写「画：GPT」；方舟没被叫 ──
  const r = mkRoot('a');
  const wf = works(r, 'fish');
  let got = null, seedCalls = 0;
  const gptOk = async (o) => { got = o;

 return JPG; };
  const seed = async (url, init) => { seedCalls++; got = { seed: JSON.parse(init.body) };

 return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }) }; };
  const x = await takePhoto({ root: r, who: 'fish', worksDir: wf, kind: 'together', scene: '灯室', what: '并排坐着' }, { gptImpl: gptOk, fetchImpl: seed, now: T0 });
  assert.equal(seedCalls, 0, '方舟没叫');
  assert.deepEqual(got.images.map((f) => path.basename(f)), ['sheet-top.png', '设定图-全身三视图.jpg'], '参考图顺序同方舟：图1二姐图2大姐');
  assert.match(got.prompt, /^图1是蓝发女孩的设定图[^\n]*图2是橘发女孩的设定图/);
  assert.match(got.prompt, /画风：/, '姐姐们拍的提示词照旧');
  assert.match(fs.readFileSync(x.saved.file.replace(/\.\w+$/, '.md'), 'utf8'), /画：GPT\n$/);
  assert.equal(x.mime, 'image/jpeg');
  ok('先 GPT：提示词和参考图跟方舟同一份，姐姐们的写法不变，记录写「画：GPT」');

  // ── 7. GPT 不成：方舟接着拍；方舟也没接就给人话；额度只扣一次 ──
  const gptBad = async () => { throw new GptImageError('quota', 'usage limit'); };
  const y = await takePhoto({ root: r, who: 'sister', worksDir: works(r, 'sister'), scene: '客厅', what: '喝茶' }, { gptImpl: gptBad, fetchImpl: seed, now: T0 + 60e3 });
  assert.equal(seedCalls, 1, 'GPT 不成换方舟');
  assert.match(got.seed.prompt, /喝茶/);
  assert.match(fs.readFileSync(y.saved.file.replace(/\.\w+$/, '.md'), 'utf8'), /画：方舟\n$/);
  const r2 = mkRoot('nokey', { key: false });
  await assert.rejects(takePhoto({ root: r2, who: 'fish', worksDir: works(r2, 'fish'), scene: 'x', what: 'y' }, { gptImpl: gptBad, fetchImpl: seed, now: T0 }),
    (e) => e instanceof PhotoError && /额度这会儿用完了/.test(e.message) && !/usage limit/.test(e.message));
  await assert.rejects(takePhoto({ root: r2, who: 'fish', worksDir: works(r2, 'fish'), scene: 'x', what: 'y' }, { gptImpl: async () => { throw new GptImageError('refused'); }, fetchImpl: seed, now: T0 }), /不让画的东西/);
  const z = await takePhoto({ root: r2, who: 'fish', worksDir: works(r2, 'fish'), scene: 'x', what: 'y' }, { gptImpl: gptOk, fetchImpl: seed, now: T0 });
  assert.ok(z.saved.file, '方舟没接 Key、GPT 画得成就照样拍');
  assert.equal(seedCalls, 1, '没 Key 时方舟一次没叫');
  ok('GPT 不成换方舟（记「画：方舟」）；方舟没接 Key 时 GPT 能画就照拍、不成给人话，不漏原始报错');

  // ── 8. 白珑自己拍：走 GPT，提示词只留必要的 ──
  const s = await takePhoto({ root: r, who: 'sanmei', worksDir: works(r, 'sanmei'), what: '退潮的沙滩上，我举起海玻璃对着太阳，胶片风' }, { gptImpl: gptOk, fetchImpl: seed, now: T0 });
  assert.match(got.prompt, /这是银发女孩的自拍/);
  assert.match(got.prompt, /胶片风/);
  assert.doesNotMatch(got.prompt, /画风：|第一人称自拍|时间与天色|场景：/, '不补画风、自拍视角、时间、场景');
  assert.ok(s.saved.file);
  ok('白珑自己拍：画面画风照她写的，不补小手册那套');

  console.log(`全部通过：${passed} 组`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
