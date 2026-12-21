// 2026-12-16 白珑补齐「收消息、看图、叫醒和睡」（sanmei/intake.mjs + sanmei.mjs 接线）。
// 全在临时目录里：不连 QQ、不联网（下载器换假的）、不起她的程序、不碰线上数据、不碰 Edge。
// 用法：node scripts/test-sanmei-intake.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  segLabel, plainText, expandForward, pokeVerdict, pokeLine, sleepStimOf, judgeAsleep, wokeWhy, lastJsonLine, bodyUrges, createUrgeWatch,
  imageRefsOf, stickerLabeler, planImages, imagesNote, createSanmeiEyes, audienceOf, doSaidTexts, selfNamesFor, sanmeiDirection, batchDirectionFact,
  sanmeiUtterance, recentMemesLine, sanmeiMemeBook, BODY_REMIND_MS
} from '../sanmei/intake.mjs';
import { larynxOrgan } from '../src/organs/larynx-organ.js';
import { physioNowOf } from '../src/organs/organ-log.js';
import { VIEW_BATCH } from '../src/multi-image.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1')), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sanmei-intake-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const IDS = { selfId: '700', ownerId: '100', sisterId: '200', fishId: '300' };

try {
  // ── 1. 消息段 → 字：小黄脸叫什么、卡片、文件、引用原话 ──
  assert.equal(segLabel({ type: 'face', data: { id: '14' } }), '[表情:微笑]');
  assert.match(segLabel({ type: 'json', data: { data: JSON.stringify({ app: 'com.tencent.structmsg', prompt: '[分享]x', meta: { news: { title: '一篇文章', desc: '简介', jumpUrl: 'https://example.com/a' } } }) } }), /一篇文章/);
  assert.match(segLabel({ type: 'file', data: { name: '报告.pdf', file_size: 12_345 } }), /报告\.pdf.*qq_read_file/);
  assert.equal(segLabel({ type: 'text', data: { text: 'x' } }), null);
  assert.equal(plainText([{ type: 'text', data: { text: '看' } }, { type: 'face', data: { id: '14' } }, { type: 'image', data: {} }]), '看[表情:微笑][图片]');
  ok('小黄脸写出名字、卡片 / 文件解析成字、引用原话拼得出来');

  // ── 2. 合并转发展开（里面的图拿出来） ──
  const fwdReq = async (action, p) => { assert.equal(action, 'get_forward_msg'); assert.equal(p.id, 'abc123');

    return { data: { messages: [{ sender: { nickname: '阿甲' }, message: [{ type: 'text', data: { text: '你好呀' } }, { type: 'image', data: { url: 'https://example.com/a.png', file: '0123456789abcdef0123.png' } }] }, { sender: { nickname: '阿乙' }, content: [{ type: 'text', data: { text: '嗯' } }] }] } }; };

  const fwd = await expandForward(fwdReq, { id: 'abc123' });
  assert.match(fwd.text, /\[聊天记录，共 2 条\]\n阿甲：你好呀\[图片\]\n阿乙：嗯\n\[聊天记录完\]/);
  assert.equal(fwd.refs.length, 1);
  assert.equal(fwd.refs[0].from, 'forward');
  assert.equal(await expandForward(async () => { throw new Error('x'); }, { id: 'abc' }), null, '读不到退回占位字');
  assert.equal(await expandForward(fwdReq, { id: 'bad id with space' }), null);
  ok('合并转发展开成「某某：…」、图拿出来，读不到给 null');

  // ── 3. 拍一拍 ──
  const allow = (g) => g === '55';
  assert.equal(pokeVerdict({ sub_type: 'poke', notice_type: 'notify', user_id: 100, target_id: 700 }, { ...IDS, allowGroup: allow }).action, 'wake');
  assert.equal(pokeVerdict({ sub_type: 'poke', user_id: 100 }, { ...IDS, allowGroup: allow }).key, 'private:100', '私聊里不带被拍的人就是拍她');
  assert.equal(pokeVerdict({ sub_type: 'poke', user_id: 999, target_id: 700 }, { ...IDS, allowGroup: allow }).action, 'ignore', '外人私聊拍不理');
  assert.equal(pokeVerdict({ sub_type: 'poke', user_id: 700, target_id: 100 }, { ...IDS, allowGroup: allow }).action, 'ignore', '自己拍的不算');
  assert.equal(pokeVerdict({ sub_type: 'poke', group_id: 55, user_id: 999, target_id: 700 }, { ...IDS, allowGroup: allow }).action, 'wake');
  assert.equal(pokeVerdict({ sub_type: 'poke', group_id: 55, user_id: 999, target_id: 100 }, { ...IDS, allowGroup: allow }).action, 'record', '别人互相拍只记');
  assert.equal(pokeVerdict({ sub_type: 'poke', group_id: 66, user_id: 999, target_id: 700 }, { ...IDS, allowGroup: allow }).action, 'ignore', '不在白名单的群');
  assert.equal(pokeVerdict({ sub_type: 'group_increase' }, IDS).action, 'ignore');
  assert.equal(pokeLine({ actor: '老大', action: '戳了戳', target: '我', suffix: '的小脑袋' }), '[拍一拍] 老大 戳了戳 我 的小脑袋');
  ok('拍一拍：拍她叫醒、别人互相拍只记、外人私聊和别的群不理');

  // ── 4. 睡着时来的动静：按睡眠深浅（老大 / 姐姐们 / 群友分开） ──
  const s1 = sleepStimOf({ kind: 'private', uid: '100', ...IDS, text: '醒醒' });
  assert.deepEqual([s1.kind, s1.fromOwner, s1.fromSister], ['private', true, false]);
  assert.equal(sleepStimOf({ kind: 'group', uid: '200', gid: '55', ...IDS, house: false }).fromSister, false, '别的群里姐姐说话按群消息算');
  assert.equal(sleepStimOf({ kind: 'group', uid: '300', gid: '55', ...IDS, house: true }).fromSister, true, '小房子里算姐姐');
  assert.deepEqual(sleepStimOf({ kind: 'poke', uid: '100', ...IDS }), { kind: 'poke', fromOwner: true, fromSister: false, house: false, private: true });
  const judged = [];
  const sleeper = (o = {}) => ({ asleep: () => true, forcedUntil: () => 0, judgeTouch: (s) => { judged.push(s);

 return 'verdict' in o ? o.verdict : { wake: s.fromOwner, stage: 'N2', why: s.fromOwner ? 'over' : 'not-waker', wakeState: { inertia: { level: 0.4 }, remembers: true } }; }, ...o });
  const vOwner = judgeAsleep(sleeper(), s1, { by: '老大' });
  assert.equal(vOwner.woke, true);
  assert.equal(vOwner.why, '被老大叫醒了（有点迷糊，还隐约记得刚才在做梦）');
  assert.equal(judgeAsleep(sleeper(), sleepStimOf({ kind: 'group', uid: '999', gid: '55', ...IDS }), { by: '路人' }).woke, false, '群友闲聊不醒');
  assert.equal(judged.length, 2, '每条都过睡眠阶段（跟大姐一样记刺激）');
  assert.equal(judgeAsleep({ asleep: () => false }, s1).awake, true);
  const forced = sleeper({ forcedUntil: () => 1, judgeTouch: () => { throw new Error('控制台让睡时不判'); } });
  assert.equal(judgeAsleep(forced, s1, { by: '老大' }).woke, true, '控制台让睡：老大私聊照样叫得醒');
  assert.equal(judgeAsleep(forced, sleepStimOf({ kind: 'private', uid: '200', ...IDS }), { by: '大姐' }).woke, false, '控制台让睡：别人叫不醒');
  assert.equal(judgeAsleep(sleeper({ verdict: null }), s1, { cfg: { sleepStages: { live: false } }, by: '老大' }).woke, true, '判醒关着：退回老规矩，老大私聊叫得醒');
  assert.equal(judgeAsleep(sleeper({ verdict: null }), sleepStimOf({ kind: 'private', uid: '300', ...IDS }), { cfg: { sleepStages: { live: false } } }).woke, false);
  assert.equal(wokeWhy({ wakeState: { inertia: { level: 0.1 } } }, '二姐', '拍'), '被二姐拍醒了');
  ok('睡着时：老大私聊、姐姐们、群友分开按睡眠阶段判；控制台让睡只认老大私聊；判醒关着退回老规矩');

  // ── 5. 自己醒：激素冲动 + 身上的急事 ──
  const lf = path.join(tmp, 'hormones-sanmei.jsonl');
  fs.writeFileSync(lf, `${JSON.stringify({ at: 'a', would: [] })}\n${JSON.stringify({ at: 'b', would: ['ownerPing'] })}\n{"at":"c","wo`);
  assert.equal(lastJsonLine(lf).at, 'b', '最后半行跳过');
  assert.equal(lastJsonLine(path.join(tmp, 'nope.jsonl')), null);

  const memo = {};
  const n = (hunger, bladder) => ({ systems: { digestion: { hunger }, urinary: { thirst: 0 } }, water: { bladder }, sleep: { asleep: false } });
  assert.deepEqual(bodyUrges(n(0.6, 0), memo, 0), [], '有点饿那一级不叫');
  assert.deepEqual(bodyUrges(n(0.75, 360), memo, 1000), ['饿了', '想上厕所了']);
  assert.deepEqual(bodyUrges(n(0.75, 360), memo, 2000), [], '同一级不再叫');
  assert.deepEqual(bodyUrges(n(0.75, 360), memo, 1000 + BODY_REMIND_MS), ['饿了', '想上厕所了'], '三个钟头还那样再叫一次');
  assert.deepEqual(bodyUrges({ ...n(0.9, 500), sleep: { asleep: true } }, {}, 0), [], '睡着不叫');

  let clock = 0, asleep = false;
  let line = { at: 'b', would: ['ownerPing', 'sticker'], asleep: false };
  let body = null;
  const woke = [];
  const uw = createUrgeWatch({ cfg: {}, stateDir: tmp, isAsleep: () => asleep, wake: (w) => woke.push(w), now: () => clock, readLine: () => line, readBody: () => body });
  assert.equal(uw.tick(), '这会儿心里：想找老大了。');
  assert.equal(uw.tick(), '', '同一行不再叫');
  line = { at: 'c', would: ['groupChat'], asleep: false };
  clock = 5 * 60e3;
  assert.equal(uw.tick(), '', '十分钟里不连着叫（花费保护）');
  line = { at: 'd', would: ['sisterPing'], asleep: false };
  body = n(0.75, 0);
  clock = 11 * 60e3;
  assert.equal(uw.tick(), '这会儿心里：想找大姐了。身上：饿了。'); // 2026-12-16 想念按人拆开：找大姐、找二姐分开叫
  asleep = true;
  line = { at: 'e', would: ['ownerPing'], asleep: true };
  clock = 30 * 60e3;
  assert.equal(uw.tick(), '', '睡着不叫');
  asleep = false;
  line = { at: 'f', would: ['journal'], asleep: false };
  const off = createUrgeWatch({ cfg: { hormoneWake: { enabled: false }, bodyWake: { enabled: false } }, stateDir: tmp, now: () => clock, readLine: () => line, readBody: () => n(0.9, 500), wake: () => assert.fail('关着不该叫') });
  assert.equal(off.tick(), '');
  assert.equal(woke.length, 2);
  ok('激素「想找老大 / 想找姐姐们 / 想去群里」、身上饿渴憋到那一级叫她自己醒；睡着不叫；十分钟一次；config 关得掉');

  // ── 6. 看图：9 张、记过的表情不附、对梗、存文件、没看清说原因 ──
  const segs = Array.from({ length: 11 }, (_, i) => ({ type: 'image', data: { url: `https://img.example/${i}.png`, file: `${String(i).padStart(2, '0')}aaaaaaaaaaaaaaaaaaaa.png`, summary: i === 0 ? '[动画表情]' : '' } }));
  const refs = imageRefsOf(segs, '5555');
  assert.equal(refs.length, 11);
  assert.deepEqual([refs[0].mid, refs[0].idx, refs[0].of], ['5555', 1, 11]);
  assert.equal(imageRefsOf([{ type: 'mface', data: { emoji_id: 'abcdef0123456789abcdef0123456789', summary: '[开心]' } }], '1')[0].sticker, true, '商城表情按 emoji_id 拼地址');

  const book = { info: (key) => (key === refs[10].key ? { prior: 3, note: '狗头保命' } : { prior: 0, note: '' }), observe: (r) => (r.key === refs[10].key ? '[表情：见过 3 次，你记的：狗头保命]' : '') };
  const lab = stickerLabeler(book, segs, { msgId: '5555', from: '老大' });
  assert.equal(lab(segs[10]), '[表情：见过 3 次，你记的：狗头保命]');
  assert.equal(lab(segs[1]), '');

  const plan = planImages([...refs, refs[2]], VIEW_BATCH, (r) => book.info(r.key));
  assert.equal(plan.length, 11, '同一张去重');
  assert.equal(plan.filter((p) => p.status === 'want').length, VIEW_BATCH);
  assert.equal(plan.find((p) => p.key === refs[10].key).status, 'seen', '记过印象的不再附');
  assert.equal(plan.filter((p) => p.status === 'skipped').length, 1);

  const imgDir = path.join(tmp, 'img');
  fs.mkdirSync(imgDir);
  const fetched = [];
  const fakeFetch = async (url) => { fetched.push(url);

 if (url.includes('/3.png')) throw new Error('下载超时了 timeout');

    return { buffer: PNG }; };

  const req = async (action) => (action === 'get_rkey' ? { data: [{ rkey: '&rkey=zz' }] } : { data: null });
  const hints = { hintsFor: async (bufs) => bufs.map((_, i) => (i === 0 ? '（这张图里的字像是「X」那个梗）' : '')) };
  const eyes = createSanmeiEyes({ request: req, cfg: {}, imgDir, stickers: book, fetchBuffer: fakeFetch, hints });
  const seen = await eyes.view(refs, { sessionKey: 'group:55' });
  assert.equal(seen.files.length, 8, '9 张里 1 张下载超时');
  assert.ok(seen.files.every((f) => f.endsWith('.png') && fs.existsSync(f)));
  assert.match(seen.note, /第 1 张附图 = 消息号 5555 第 2\/11 张的图（这张图里的字像是「X」那个梗）/);
  assert.match(seen.note, /没看清，下载超时了/);
  assert.match(seen.note, /这次没附（一次最多附 9 张），想看可以用 qq_message_images/);
  assert.match(seen.note, /我记的：狗头保命/);
  assert.ok(fetched.every((u) => u.startsWith('https://img.example/')), '只走注入的下载器（线上是 safeFetchBuffer）');

  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(imgDir, `in-0000${String(i).padStart(3, '0')}.png`), PNG);

  await eyes.view(refs.slice(0, 1));
  assert.ok(fs.readdirSync(imgDir).filter((f) => f.startsWith('in-')).length <= 30, '只留最近 30 张');
  assert.equal(imagesNote([]), '');
  const eyesSrc = fs.readFileSync(path.join(ROOT, 'sanmei', 'intake.mjs'), 'utf8');
  assert.match(eyesSrc, /fetchBuffer = safeFetchBuffer/, '默认下载器是家里带内网防护的 safeFetchBuffer');
  assert.match(eyesSrc, /createImageText\(\{ remote: ocrViaService/, '认字问记忆服务，不另起 Python');
  ok('看图：一次 9 张、同一张去重、记过的表情不附只说印象、没取到说原因、图里的字对梗、存成正确扩展名、只留 30 张');

  // ── 7. 梗本：收、回两头 + 最近学会的梗 ──
  const H = new Set(['55']);
  assert.equal(audienceOf('private:100', { ...IDS, houseIds: H }), 'owner');
  assert.equal(audienceOf('private:300', { ...IDS, houseIds: H }), 'sister');
  assert.equal(audienceOf('group:55', { ...IDS, houseIds: H }), 'house');
  assert.equal(audienceOf('group:66', { ...IDS, houseIds: H }), 'group');
  assert.deepEqual(doSaidTexts([{ tool: 'qq_send', args: '{"where":"group:66","text":"芜湖起飞"}' }, { tool: 'kitchen', args: '{}' }, { tool: 'qq_send_voice', args: { text: '晚安' } }]), [{ text: '芜湖起飞', where: 'group:66' }, { text: '晚安', where: '' }]);
  assert.equal(recentMemesLine({ cfg: { memeBook: { enabled: false } } }), '');
  assert.equal(typeof recentMemesLine(), 'string');
  const mb = sanmeiMemeBook();
  assert.ok(mb.files.json.replaceAll('\\', '/').includes('/sanmei/home/'), '梗本是她自己脑子里的那本');
  assert.equal(typeof mb.noteFor, 'function');
  assert.equal(typeof mb.noteUse, 'function');
  ok('梗本：按地方算当着谁、用工具发出去的话也记、最近学会的梗给得出（关了给空）、读她自己那本');

  // ── 8. 群里这句对谁说 ──
  const me = selfNamesFor({ nickname: '白珑' }, ['GPT']);
  assert.ok(!me.includes('GPT'), 'GPT 是泛称，不算她的名字');
  assert.equal(sanmeiDirection({ text: '白珑你看呢', speaker: '路人', selfNames: me }).label, '在叫你');
  assert.match(sanmeiDirection({ text: 'gpt 真好用', speaker: '路人', selfNames: me }).label, /别处的 GPT/);
  assert.equal(sanmeiDirection({ text: '@大姐小克 吃了吗', speaker: '老大', atOthers: ['大姐小克'], selfNames: me, house: true }).label, '在跟大姐小克说');
  assert.equal(sanmeiDirection({ text: '好的', speaker: '路人', quotedOther: true, selfNames: me }).label, '在回别人的话');
  assert.equal(batchDirectionFact([{ toHer: true }, { toOther: true }, {}]), '这 3 条里有 1 条 @、引用或叫了你，别的不一定是对你说；1 条明着 @ 或引用别人');
  assert.equal(batchDirectionFact([{ toHer: true }]), '');
  ok('群里每句标方向（叫她 / 跟别人 / 撞名 GPT / 回别人）、这批几条冲她来');

  // ── 9. 声带：她发的语音记进 共享/声带/说-sanmei.jsonl；她的身体核心按 sanmei/state 找 ──
  const th = sanmeiUtterance({ text: '晚安呀', key: 'private:100', perHour: 6, root: tmp });
  th.warm(true);
  th.finish({ sent: true, verified: null });
  sanmeiUtterance({ text: '再说一句', key: 'private:100', root: tmp }).finish({ blocked: 'hour' });
  const rows = fs.readFileSync(path.join(tmp, '共享', '声带', '说-sanmei.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].who, rows[0].sent, rows[0].chars, rows[1].blocked], ['sanmei', true, 3, 'hour']);
  assert.ok(!JSON.stringify(rows).includes('晚安') && !JSON.stringify(rows).includes('private:100'), '不记原话和号码');
  const lo = larynxOrgan(tmp, 'sanmei');
  assert.equal(lo.ok, true);
  assert.equal(lo.today.said, 1);
  fs.mkdirSync(path.join(tmp, 'sanmei', 'state'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'sanmei', 'state', 'physio-sanmei.json'), JSON.stringify({ at: new Date().toISOString(), now: { t: 1 } }));
  assert.deepEqual(physioNowOf(tmp, 'sanmei')?.now, { t: 1 });
  ok('语音记进声带（控制台声带块读得到，不记原话和号码）；声带那份身体按 sanmei/state 读');

  // ── 10. sanmei.mjs 接线（读源码，不起她的程序） ──
  const sm = fs.readFileSync(path.join(ROOT, 'sanmei', 'sanmei.mjs'), 'utf8');
  assert.match(sm, /'search_meme_wiki'/, '梗百科放行');
  assert.doesNotMatch(sm, /'shelf_arrange'|'shelf_edit'|'shelf_remove'|'shelf_trash'/, '书架管理员那四样不给');
  assert.match(sm, /bot\.onNotice\?\.\('notify'/, '听拍一拍');
  assert.equal((sm.match(/if \(!awakeFor\(\{ kind: '(?:private|group|poke)'/g) || []).length, 3, '私聊、群、拍一拍都按睡眠深浅判');
  assert.match(sm, /if \(isSelf && body\.asleep\(\)\)/, '睡着时程序的钟不把她叫起来');
  assert.match(sm, /createUrgeWatch\(\{ cfg, stateDir: STATE_DIR/, '激素 / 身上叫醒');
  assert.match(sm, /if \(!minutes && h >= 1 && h < 7\)/, '程序定的钟照旧避开北京 1–7 点');
  assert.match(sm, /eyes\.view\(refs/, '看图走 intake 的眼睛');
  assert.doesNotMatch(sm, /await fetch\(u/, '不再用普通 fetch 下图');
  assert.match(sm, /sanmeiUtterance\(\{ text: t, key/, '语音记声带');
  assert.match(sm, /peekHold\(\{ key, isGroup, peeked, t0, d \}\)/, '发前看一眼');
  assert.match(sm, /noteMemeUse\(key, txt\)/, '说出去的话记梗用上');
  assert.match(sm, /memeNoteFor\(seg\.body, key\)/, '收到时认梗');
  assert.match(sm, /isMovedIn\('sanmei'\)\) startEarShadow\(\{ who: 'sanmei'/, '在家时听周围');
  assert.match(sm, /runHomeActs\(d\.do, \{[^}]*\bhub,/, '工具接线没动');
  ok('sanmei.mjs 接上了：梗百科、拍一拍、睡眠深浅、激素叫醒、看图、声带、发前看一眼、梗本两头、耳朵');
} finally {
  try { sanmeiMemeBook().flush(); } catch { /* 没写什么 */ }

  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${passed} 组全部通过`);
process.exit(0);
