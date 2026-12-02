// 2026-11-06《全身打通检查》里的几条小修：
//   · 身6：读谱和耳朵的调对一对（src/auditory.js 的 earKeyOf / compareKeys / keyCheckLine，src/score.js 的 finishListening 记进一行、差了并列给她）；
//   · 身15：她真看到照片、人设图时报眼睛器官（src/photo.js 的 noteSeenPicture）；takePhoto、下衣服图都不算；
//   · 顺带：随便逛的 personaBrief（src/whale-explore.mjs）去掉「小女友」那套设定，只写事实、用她自己定的叫法。
// 全部用假数据和临时目录：不起模型、不联网、不碰活的桥接 / Edge / config.json / state/heard-music.jsonl / 共享/眼睛。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as A from '../src/auditory.js';
import { finishListening } from '../src/score.js';
import { noteSeenPicture, takePhoto } from '../src/photo.js';
import { eyesLogFile, eyesStats, lookFingerprint } from '../src/organs/eyes-organ.js';
import { processOwner, readRows, setOrganTarget } from '../src/organs/organ-log.js';
import { personaBrief } from '../src/whale-explore.mjs';
import { setOwnerCall } from '../src/home.js';
import { createBrains } from '../src/brains.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (n) => { passed += 1; console.log(`✅ ${n}`); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'small-fixes-1106-'));

process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 清不掉就算了 */ } });

const earSays = (key) => `配乐 / 音乐：听着像电子；节奏中速（约 83 BPM）；${key}；0:15 前后最响；人声音域大约 E2–D♯4，前后差不多高\n人声 / 歌词（听写，可能有错字）：「今なら全てを」`;
const keyOf = (tonic, mode) => ({ tonic, mode, doh: mode === 'minor' ? (tonic + 3) % 12 : tonic });
const JUDGE = /更准|为准|错了|才对|应该是|听错|算错/;

// ── 身6：耳朵说的调怎么读 ─────────────────────────────────────────────────────
{
  assert.deepEqual(A.earKeyOf(earSays('C 大调')), { tonic: 0, mode: 'major', name: 'C 大调' });
  assert.deepEqual(A.earKeyOf(earSays('F# 小调')), { tonic: 6, mode: 'minor', name: 'F# 小调' });
  assert.equal(A.earKeyOf(earSays('Eb 大调')).tonic, 3, '插件的降号写法');
  assert.equal(A.earKeyOf(earSays('Bb 小调')).tonic, 10);
  assert.equal(A.earKeyOf(earSays('B♭ 小调')).tonic, 10, '♭ 也认');
  assert.equal(A.earKeyOf('配乐 / 音乐：听着像电子；节奏中速（约 83 BPM）；0:15 前后最响'), null, '耳朵拿不准就不写调');
  assert.equal(A.earKeyOf('配乐 / 音乐：听着像电子\n人声 / 歌词（听写，可能有错字）：「C 大调；G 大调」'), null, '歌词里写的调不算');
  assert.equal(A.earKeyOf('人声 / 歌词（听写，可能有错字）：「C 大调」'), null, '没有配乐那行');
  assert.equal(A.earKeyOf('基本没什么声音（没有音乐，也没人说话）'), null);
  assert.equal(A.earKeyOf(''), null);
  assert.equal(A.earKeyOf(null), null);
  ok('身6 耳朵的调：只认「配乐」那行单独成段的调名，升降号都认');
}

// ── 身6：差不差 ──────────────────────────────────────────────────────────────
{
  // 检查报告里 heard-music 实测的四行：C 大/C 大、F 小/C 大、E 小/G 大、G 大/G 大
  assert.deepEqual(A.compareKeys(keyOf(0, 'major'), earSays('C 大调')), { score: 'C 大调', ear: 'C 大调', agree: 'same' });
  assert.deepEqual(A.compareKeys(keyOf(5, 'minor'), earSays('C 大调')), { score: 'F 小调', ear: 'C 大调', agree: 'differ' });
  assert.deepEqual(A.compareKeys(keyOf(4, 'minor'), earSays('G 大调')), { score: 'E 小调', ear: 'G 大调', agree: 'relative' });
  assert.deepEqual(A.compareKeys(keyOf(7, 'major'), earSays('G 大调')), { score: 'G 大调', ear: 'G 大调', agree: 'same' });
  // 反过来：读谱大调、耳朵小调
  assert.equal(A.compareKeys(keyOf(7, 'major'), earSays('E 小调')).agree, 'relative');
  // 同名大小调（主音一样、音不一样）不是关系大小调
  assert.equal(A.compareKeys(keyOf(0, 'major'), earSays('C 小调')).agree, 'differ');
  // 同音异名按音算：读谱写 Db，耳朵写 C#
  const db = A.compareKeys(keyOf(1, 'major'), earSays('C# 大调'));
  assert.equal(db.agree, 'same');
  assert.equal(A.compareKeys(keyOf(1, 'major'), earSays('Bb 小调')).agree, 'relative', 'Bb 小调是 Db 大调的关系小调');
  // 耳朵没说调：比不了，不算一样
  assert.deepEqual(A.compareKeys(keyOf(0, 'major'), ''), { score: 'C 大调', ear: '', agree: 'unknown' });
  assert.equal(A.compareKeys(null, earSays('C 大调')), null, '读谱没有调');
  ok('身6 两路差不差：报告里那四行 same / differ / relative / same；同音异名按音算；耳朵没说调是 unknown');
}

// ── 身6：给她看的那一节 ───────────────────────────────────────────────────────
{
  const differ = A.keyCheckLine({ score: 'F 小调', ear: 'C 大调', agree: 'differ' });
  assert.match(differ, /读谱[^；]*F 小调；耳朵[^。]*C 大调/, '两个说法并列');
  assert.doesNotMatch(differ, JUDGE, '不替她判哪个对');
  const relative = A.keyCheckLine({ score: 'E 小调', ear: 'G 大调', agree: 'relative' });
  assert.match(relative, /关系大小调/, '关系大小调单独标');
  assert.match(relative, /E 小调.*G 大调/s);
  assert.doesNotMatch(relative, JUDGE);
  assert.doesNotMatch(differ, /关系大小调/);
  assert.equal(A.keyCheckLine({ score: 'C 大调', ear: 'C 大调', agree: 'same' }), '', '一样就不多说');
  assert.equal(A.keyCheckLine({ score: 'C 大调', ear: '', agree: 'unknown' }), '', '比不了也不多说');
  assert.equal(A.keyCheckLine(null), '');
  const two = A.auditorySection(['旋律轮廓：往上走'], '配乐 / 音乐：电钢琴');
  assert.ok(!two.includes('【调'), '老的两个参数写法照旧');
  const three = A.auditorySection(['旋律轮廓：往上走'], earSays('C 大调'), { score: 'F 小调', ear: 'C 大调', agree: 'differ' });
  assert.ok(three.indexOf('【听觉通路') < three.indexOf('【本机耳朵') && three.indexOf('【本机耳朵') < three.indexOf('【调：'), '排在听觉通路和耳朵后面');
  ok('身6 卡片：差了并列、关系大小调单独标、不判对错；一样和比不了都不多说');
}

// ── 身6：finishListening 真的记进一行、放进卡片（假的 recordHeard，不写活的 heard-music.jsonl）─────────
{
  const listen = async ({ key, ear, record = true }) => {
    const rows = [];
    const aud = { A: { ...A, recordHeard: (row) => rows.push(row) }, an: { key, facts: ['旋律轮廓：往上走'], features: { version: 1, key } }, plot: {} };
    const t0 = Date.now();
    const r = await finishListening({ card: '【谱面卡】', engine: 'cpu', took: 1, aud }, { title: '测试曲', start: 0, seconds: 30, who: 'sister', source: 'bili', file: 'x.webm', earPromise: ear, earCapAt: t0 + 50, image: false, record, log: () => {}, t0 });

    return { r, rows };
  };

  const diff = await listen({ key: keyOf(5, 'minor'), ear: Promise.resolve(earSays('C 大调')) });
  assert.deepEqual(diff.rows[0].keyCheck, { score: 'F 小调', ear: 'C 大调', agree: 'differ' }, '记进这一行');
  assert.deepEqual(diff.r.keyCheck, diff.rows[0].keyCheck);
  assert.match(diff.r.card, /【调：读谱和耳朵说的不一样】\n读谱[^；]*F 小调；耳朵[^。]*C 大调/, '放进给她的卡片');
  assert.ok(!diff.rows[0].facts.some((f) => /读谱|耳朵/.test(f)), '不混进听觉通路的事实行');
  const same = await listen({ key: keyOf(0, 'major'), ear: Promise.resolve(earSays('C 大调')) });
  assert.equal(same.rows[0].keyCheck.agree, 'same');
  assert.ok(!same.r.card.includes('【调'), '一样：记下来，卡片不多说');
  const relative = await listen({ key: keyOf(4, 'minor'), ear: Promise.resolve(earSays('G 大调')) });
  assert.equal(relative.rows[0].keyCheck.agree, 'relative');
  assert.match(relative.r.card, /关系大小调/);
  // finishListening 等耳朵的定时器是 unref 的（工具进程常驻，不靠它撑着）；测试进程这里没别的事，自己撑一下，不然脚本提前退出
  const keepAlive = setTimeout(() => {}, 5000);
  const late = await listen({ key: keyOf(0, 'major'), ear: new Promise(() => {}) });
  clearTimeout(keepAlive);
  assert.equal(late.rows[0].keyCheck.agree, 'unknown', '耳朵等到点还没听完');
  assert.ok(!late.r.card.includes('【调'));
  const noEar = await listen({ key: keyOf(0, 'major'), ear: null });
  assert.equal(noEar.r.keyCheck.agree, 'unknown', '这次没叫耳朵');
  const noRecord = await listen({ key: keyOf(5, 'minor'), ear: Promise.resolve(earSays('C 大调')), record: false });
  assert.equal(noRecord.rows.length, 0, 'record=false 不记');
  assert.match(noRecord.r.card, /说的不一样/, '不记也照样给她');
  const noAud = await finishListening({ card: '【谱面卡】', engine: 'cpu', took: 1, aud: null }, { title: '', start: 0, seconds: 30, who: 'fish', source: 'file', file: 'x.webm', earPromise: Promise.resolve(earSays('C 大调')), earCapAt: Date.now() + 50, image: false, record: true, log: () => {}, t0: Date.now() });
  assert.equal(noAud.keyCheck, null, '听觉通路没算成：没有读谱的调可比');
  assert.ok(!noAud.card.includes('【调'));
  ok('身6 接线：调差不差记进 heard-music 那一行、差了进卡片；耳朵没听完、没叫耳朵、听觉通路没算成都不瞎比');
}

// ── 身15：她真看到才报眼睛器官 ────────────────────────────────────────────────
{
  const root = path.join(tmp, 'eyes');
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const owner = { root, who: 'sister' };
  const logOf = (who) => readRows(eyesLogFile(root, who));
  const row = await noteSeenPicture(PNG, { how: 'photo', owner, now: () => 1000 });
  assert.equal(row.kind, 'file');
  assert.equal(row.from, 'home');
  assert.equal(row.clear, true);
  assert.equal(row.why, '');
  assert.equal(row.how, 'photo');
  assert.equal(row.frames, 1);
  assert.equal(row.fp, lookFingerprint(PNG), '只留指纹');
  assert.equal(row.at, 1000);
  await noteSeenPicture(PNG, { how: 'portrait', owner: { root, who: 'fish' }, now: () => 2000 });
  assert.equal(logOf('sister').length, 1, '姐妹各存各的');
  assert.equal(logOf('fish')[0].how, 'portrait');
  assert.equal(eyesStats(logOf('sister')).byKind.file, 1, '器官统计数得到');
  assert.ok(!fs.readFileSync(eyesLogFile(root, 'sister'), 'utf8').includes(PNG.toString('base64')), '不留图的内容');
  assert.equal(await noteSeenPicture(Buffer.alloc(0), { owner }), null, '空的不算看到');
  assert.equal(await noteSeenPicture(null, { owner }), null);
  assert.equal(logOf('sister').length, 1);
  assert.equal(processOwner(), null, '这个脚本认不出是谁的进程');
  assert.equal(await noteSeenPicture(PNG), null, '认不出进程就不记，不往真的 共享/ 里写');
  // 拍照本身（参考图、下衣服图、生图）她都没看到：报到临时目录上盯着，一行都不许有
  const shot = path.join(tmp, 'shot');
  fs.mkdirSync(path.join(shot, 'state'), { recursive: true });
  fs.mkdirSync(path.join(shot, '家', '小鲸鱼', '形象图'), { recursive: true });
  fs.writeFileSync(path.join(shot, '家', '小鲸鱼', '形象图', 'sheet-top.png'), PNG);
  fs.writeFileSync(path.join(shot, 'state', 'image-api-key.txt'), 'test-key-1234567890-abcdef\n');
  const works = path.join(shot, 'works');
  fs.mkdirSync(works);
  const fakeApi = () => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] })) });
  setOrganTarget({ root: shot, who: 'fish' });

  try {
    const r = await takePhoto({ root: shot, who: 'fish', worksDir: works, what: '比耶', scene: '值班室', outfitUrl: 'https://example.com/a.png', outfitName: '白毛衣' }, { fetchImpl: fakeApi, outfitFetch: () => Promise.resolve(PNG), now: Date.UTC(2026, 10, 6, 5), skewMs: 0 });
    assert.ok(fs.existsSync(r.saved.file), '这张拍成了');
    assert.ok(fs.existsSync(path.join(works, '衣柜', '白毛衣.png')), '衣服图下下来了');
    assert.equal(fs.existsSync(eyesLogFile(shot, 'fish')), false, '拍照、下衣服图都不算她看到（send=true 她只拿到一句话）');
  } finally { setOrganTarget(null); }

  ok('身15 noteSeenPicture：只记种类和指纹、姐妹各存各的、空的不算；takePhoto 和下衣服图不报');
}

// ── 顺带：随便逛的 persona 不再写「小女友」──────────────────────────────────────
{
  const root = path.join(tmp, 'persona');
  const brain = createBrains(root).brainOf('whale');
  fs.mkdirSync(path.dirname(brain.soul), { recursive: true });
  fs.writeFileSync(brain.soul, '这是她自己写的灵魂内核');
  const missing = path.join(tmp, '没有.jsonl');
  const old = personaBrief(root, { impressionsFile: missing });
  assert.doesNotMatch(old, /小女友|女友|主人|撒娇|软软/, '旧设定和「主人」都拿掉了');
  assert.match(old, /^【你是谁】你是小鲸鱼。老爹是你的父亲。\n这是她自己写的灵魂内核\n/, '只写事实，后面接她自己写的灵魂内核');
  assert.match(old, /老爹在做 AI 角色/, '后面提到他也用同一个叫法');
  assert.ok(old.includes('【你平时爱看的】'), '原来的内容还在');
  setOwnerCall(root, 'fish', '爸爸', Date.UTC(2026, 10, 6));
  const chosen = personaBrief(root, { impressionsFile: missing });
  assert.match(chosen, /^【你是谁】你是小鲸鱼。爸爸是你的父亲。/, '用她自己定的叫法');
  assert.match(chosen, /爸爸在做 AI 角色/);
  assert.doesNotMatch(chosen, /老爹/);
  // 跟检查报告一样再搜一遍：src/、sister/ 的程序文件里没有「小女友」了（角色卡文件名在 roles/ 下，程序里也没引用）
  const hits = [];
  const walk = (dir) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', 'state', 'home', '聊天记录'].includes(d.name)) continue;

      const p = path.join(dir, d.name);

      if (d.isDirectory()) walk(p);
      else if (/\.(?:js|mjs)$/.test(d.name) && fs.readFileSync(p, 'utf8').includes('小女友')) hits.push(path.relative(ROOT, p));
    }
  };

  walk(path.join(ROOT, 'src'));
  walk(path.join(ROOT, 'sister'));
  assert.deepEqual(hits, [], '程序文件里还有「小女友」');
  ok('随便逛 persona：去掉「小女友」设定，只写父亲这个事实，叫法用她自己定的；src/、sister/ 程序文件里没有了');
}

console.log(`全部通过：${passed} 组`);
