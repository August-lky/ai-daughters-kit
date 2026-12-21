// 白珑这批补齐（2026-12-16 审查第二批）：小房子认群号、大姐跟三妹的私聊进亲近、载入时重算一次、看护线、
// 【对这个人的印象】【亲近】、消息一到就记激素（回合里不重复记）、睡着判醒只认真 @、小房子里家里人的图和「这批几条冲我来」。
// 全在临时目录里跑：不碰真的 sanmei/state、她的脑子、logs，不发 QQ，不起任何进程。群号、QQ 号都是假的。
// 用法：node scripts/test-sanmei-gaps2.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const cleanups = [];

process.on('exit', () => { for (const d of cleanups) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 下回清 */ } } });

const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); cleanups.push(d); return d; };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };

const HOUSE = '1100001'; // 假群号
const OUTSIDE = '1100002';
const ids = { ownerId: '2200001', sisterId: '2200002', fishId: '2200003', selfId: '2200004' };

const { convOfChatLog, houseIdsOf, createMindShadow } = await import('../src/mind-shadow.js');
const { createBrains } = await import('../src/brains.js');
const { incomingEvents, notYetRecorded, createSanmeiBody } = await import('../sanmei/body-tick.mjs');
const { sanmeiBondLine, sanmeiPeopleBlock } = await import('../sanmei/wake-extras.mjs');
const { createImpressions } = await import('../src/impressions.js');
const { sleepStimOf } = await import('../sanmei/intake.mjs');
const { textFlags, isCall } = await import('../src/sleep-stages.js');
const care = await import('../src/care-line.js');

/** 临时项目根：brain/brains.json 照抄（白珑的脑子目录按住户表在 sanmei/home/脑子），两份 config 的 houseGroups 写假群号。 */
function tmpRoot() {
  const r = tmp('sanmei-gaps2-root-');
  fs.mkdirSync(path.join(r, 'brain'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'brain', 'brains.json'), path.join(r, 'brain', 'brains.json'));
  writeJson(path.join(r, 'sister', 'config.json'), { houseGroups: [HOUSE] });
  writeJson(path.join(r, 'sanmei', 'config.json'), { houseGroups: { [HOUSE]: '小房子' } });

  return r;
}

// ① 聊天记录文件名：白珑的 -群<号> 认得出小房子（号码从 config 读）；大姐那边的 -三妹 是跟三妹的私聊
{
  const r = tmpRoot();
  assert.deepEqual(houseIdsOf(r, ['sister/config.json', 'sanmei/config.json']), [HOUSE], '数组、对象两种写法都认，去重');
  assert.deepEqual(houseIdsOf(r, ['没有这个.json']), [], '读不到给空');
  const hg = ['小房子', HOUSE];
  const h = convOfChatLog(`2026-12-16-群${HOUSE}.md`, { houseGroups: hg });
  assert.ok(h.house && h.type === 'group' && h.name === '小房子', '群号是小房子');
  assert.ok(!h.key.includes(HOUSE), '会话键里不留群号');
  const o = convOfChatLog(`2026-12-16-群${OUTSIDE}.md`, { houseGroups: hg });
  assert.ok(!o.house && o.name === '一个群', '别的群照旧');
  assert.equal(convOfChatLog('2026-12-16-群小房子.md').house, true, '姐妹俩的「群小房子」照旧');
  const s = convOfChatLog('2026-12-16-三妹.md');
  assert.deepEqual([s.type, s.partnerKey, s.house], ['private', 'sanmei', false], '大姐的 -三妹 是私聊、对面是 sanmei');
  assert.notEqual(s.key, convOfChatLog('2026-12-16.md').key, '跟小鲸鱼那份私聊分开');
  ok('小房子按群号认（号码从两份 config 读、不进键）；大姐的 -三妹 记录 → 跟三妹的私聊');
}

// ② 白珑的心智层：小房子里家里人说的都算冲她来；老存档（没认出小房子时算的）载入时从头重算一次，只一次
{
  const r = tmpRoot();
  const brains = createBrains(r);
  const w = { stateDir: tmp('sanmei-gaps2-state-'), chat: tmp('sanmei-gaps2-chat-'), moments: tmp('sanmei-gaps2-moments-'), idx: tmp('sanmei-gaps2-idx-') };
  const bondsFile = path.join(w.idx, '亲近.json');
  const lines = ['- 10:00 **大姐小克**：今天的海好蓝', '- 10:01 **二姐鲸鲸**：真的诶', '- 10:30 **老大**：吃饭了没'].join('\n');
  fs.writeFileSync(path.join(w.chat, `2026-12-16-群${HOUSE}.md`), `# x\n\n${lines}\n`);
  fs.writeFileSync(path.join(w.chat, `2026-12-16-群${OUTSIDE}.md`), `# x\n\n${lines.replaceAll('大姐小克', '路人甲')}\n`);
  const host = Date.parse('2026-12-16T06:00:00Z');
  const mk = () => createMindShadow({ who: 'sanmei', root: r, brains, stateDir: w.stateDir, chatLogDir: w.chat, momentsDir: w.moments, bondsFile, toolFiles: [], hormoneFile: path.join(w.stateDir, 'h.json'),
    skewMs: () => 0, clock: () => host, fetchGraph: async () => null });

  // 老存档：读到了文件末尾（当时按「一个群」读过了），大姐来往 0，没有迁移标记
  const first = mk();
  await first.tick();
  const cursorKeys = JSON.parse(fs.readFileSync(path.join(w.stateDir, 'mind-sanmei.state.json'), 'utf8')).cursors.chat;
  const st0 = JSON.parse(fs.readFileSync(bondsFile, 'utf8'));
  assert.ok(st0.state.people.sister.count >= 1 && st0.state.people.fish.count >= 1, '第一次起：小房子里大姐、二姐说的算冲她来');
  assert.ok(!st0.state.people['名:路人甲'] || st0.state.people['名:路人甲'].count === 0, '外面群里的路人没冲她说，不算来往');
  const snap = JSON.parse(fs.readFileSync(path.join(w.stateDir, 'mind-sanmei.json'), 'utf8'));
  assert.ok(snap.contagion.groups.some((g) => g.name === '小房子'), '群里气氛那条叫「小房子」');
  assert.ok(!JSON.stringify(snap).includes(HOUSE) && !JSON.stringify(cursorKeys).includes(HOUSE), '快照、进度表里没有群号');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.stateDir, 'mind-sanmei.state.json'), 'utf8')).mig, ['house-gid-1216'], '第一次起直接记上迁移做过了');

  // 造一个「老存档」：进度到末尾、大姐来往清零、去掉迁移标记 → 载入时重算
  const old = JSON.parse(fs.readFileSync(path.join(w.stateDir, 'mind-sanmei.state.json'), 'utf8'));
  delete old.mig;
  fs.writeFileSync(path.join(w.stateDir, 'mind-sanmei.state.json'), JSON.stringify(old));
  const ob = JSON.parse(fs.readFileSync(bondsFile, 'utf8'));
  ob.state.people.sister.count = 0;
  ob.state.people.sister.close = 0.5;
  fs.writeFileSync(bondsFile, JSON.stringify(ob));
  const second = mk();
  await second.tick();
  const st1 = JSON.parse(fs.readFileSync(bondsFile, 'utf8'));
  assert.ok(st1.state.people.sister.count >= 1, `老存档载入时从头重算：大姐来往回来了（${st1.state.people.sister.count}）`);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.stateDir, 'mind-sanmei.state.json'), 'utf8')).mig, ['house-gid-1216']);

  // 已经重算过：再起不重算
  const nb = JSON.parse(fs.readFileSync(bondsFile, 'utf8'));
  nb.state.people.sister.count = 99;
  fs.writeFileSync(bondsFile, JSON.stringify(nb));
  const third = mk();
  await third.tick();
  assert.equal(JSON.parse(fs.readFileSync(bondsFile, 'utf8')).state.people.sister.count, 99, '迁移做过了，不再重算');
  ok('白珑亲近：小房子里家里人的话算冲她来、气氛那条叫小房子；老存档载入时重算一次，只一次；文件里没有群号');
}

// ③ 激素：消息一到就记（标 hx），回合里 blocks 不再记；拍一拍这类没标的照旧
{
  const roleOf = (u) => (u === ids.ownerId ? 'owner' : u === ids.sisterId ? 'sister' : u === ids.fishId ? 'fish' : '');
  const fresh = [{ uid: ids.ownerId, text: '在吗', hx: true }, { uid: ids.fishId, text: '二姐拍了拍我' }, { uid: ids.selfId, text: '我说的' }];
  assert.deepEqual(notYetRecorded(fresh).map((m) => m.uid), [ids.fishId, ids.selfId]);
  assert.equal(incomingEvents(notYetRecorded(fresh), { selfId: ids.selfId, roleOf }).length, 1, '只剩没记过的那条（她自己说的不算）');
  const g = incomingEvents([{ uid: '<用户ID>', text: '哈哈', toHer: true }], { isGroup: true, roleOf });
  assert.ok(g.some((e) => e.type === 'mentioned') && g[0].toMe === true, '外面群里 @ / 回复她的算冲她来');
  const g2 = incomingEvents([{ uid: '<用户ID>', text: '哈哈' }], { isGroup: true, roleOf });
  assert.ok(g2.length === 1 && g2[0].toMe === false, '群友闲聊不算冲她');

  const stateDir = tmp('sanmei-gaps2-body-');
  const root = tmpRoot();
  const t = Date.parse('2026-12-16T06:00:00Z');
  const on = createSanmeiBody({ cfg: { body: { enabled: false, autoCare: false }, physio: { enabled: false }, sleepStages: { enabled: false }, mind: { enabled: false } }, stateDir, root, clock: () => t, intervalMs: 3600e3 });
  assert.equal(on.incoming({ uid: ids.ownerId, text: '在吗' }, { selfId: ids.selfId, roleOf }), true, '激素开着：记上了');
  assert.equal(on.incoming({ uid: ids.selfId, text: '我' }, { selfId: ids.selfId, roleOf }), false, '她自己说的不记');
  on.sleepFor(2);
  assert.equal(on.incoming({ uid: ids.sisterId, text: '睡了吗' }, { selfId: ids.selfId, roleOf }), true, '睡着时来的也记');
  on.stop();
  const off = createSanmeiBody({ cfg: { hormones: { enabled: false }, body: { enabled: false, autoCare: false }, physio: { enabled: false }, sleepStages: { enabled: false }, mind: { enabled: false } }, stateDir: tmp('sanmei-gaps2-body2-'), root, clock: () => t, intervalMs: 3600e3 });
  assert.equal(off.incoming({ uid: ids.ownerId, text: '在吗' }, { selfId: ids.selfId, roleOf }), false, '激素关着：不标 hx，回合里照旧');
  off.stop();
  ok('激素：消息一到就记（睡着也记）、记过的标 hx 回合里不重复；@ / 回复她算冲她来；激素关着不标');
}

// ④ 【对这个人的印象】【亲近】：私聊、小房子、外面的群
{
  const idx = tmp('sanmei-gaps2-bonds-');
  writeJson(path.join(idx, '亲近.json'), { state: { people: {
    owner: { name: '老大', kind: 'family', hurt: 0.4, glow: 0 },
    sister: { name: '大姐', kind: 'family', hurt: 0, glow: 0.7 },
    fish: { name: '二姐', kind: 'family', hurt: 0, glow: 0 },
    '名:路人甲': { name: '路人甲', kind: 'other', fam: 0.3, close: 0.45, hurt: 0, glow: 0 },
  } } });
  assert.equal(sanmeiBondLine(idx, [{ key: 'owner' }, { name: '二姐鲸鲸' }, { name: '大姐小克' }]), '（跟老大上回有点不愉快，心里还有点疙瘩；跟大姐最近处得挺开心）', '带排行的群名片按开头认；家里人没疙瘩没热乎就不说');
  assert.equal(sanmeiBondLine(path.join(idx, '没有'), [{ key: 'owner' }]), '', '读不到给空');
  const imFile = path.join(tmp('sanmei-gaps2-im-'), '印象.json');
  const im = createImpressions(imFile, { exempt: [ids.ownerId, ids.sisterId, ids.fishId] });
  im.update('3300001', { delta: -2, note: '老抬杠', name: '路人甲' });
  const pOwner = sanmeiPeopleBlock({ key: `private:${ids.ownerId}`, recent: [{ uid: ids.ownerId, who: '老大' }], ids, impressions: im, indexDir: idx });
  assert.equal(pOwner, '[对面这个人]（跟老大上回有点不愉快，心里还有点疙瘩）');
  const pFish = sanmeiPeopleBlock({ key: `private:${ids.fishId}`, recent: [{ uid: ids.fishId, who: '二姐鲸鲸' }], ids, impressions: im, indexDir: idx });
  assert.equal(pFish, '', '二姐没疙瘩没热乎、也没印象：不说');
  const pStranger = sanmeiPeopleBlock({ key: 'private:3300001', recent: [{ uid: '<用户ID>', who: '路人甲' }], ids, impressions: im, indexDir: idx });
  assert.ok(pStranger.startsWith('[我对他的印象]\n- 路人甲') && pStranger.includes('老抬杠') && pStranger.includes('（跟路人甲处得不错）'), pStranger);
  const recent = [{ uid: ids.sisterId, who: '大姐小克' }, { uid: '<用户ID>', who: '路人甲' }, { uid: ids.selfId, who: '我' }, { uid: ids.ownerId, who: '老大' }, { uid: ids.fishId, who: '二姐鲸鲸', silent: true }];
  const house = sanmeiPeopleBlock({ key: `group:${HOUSE}`, recent, ids, impressions: im, indexDir: idx });
  assert.ok(house.startsWith('[我对这些人的印象]') && house.includes('路人甲') && house.includes('跟老大上回有点不愉快') && house.includes('跟大姐最近处得挺开心'), house);
  assert.ok(house.indexOf('跟老大') < house.indexOf('跟大姐'), '最近说话的在前');
  assert.equal(sanmeiPeopleBlock({ key: `group:${OUTSIDE}`, recent: [{ uid: ids.fishId, who: '二姐鲸鲸' }], ids, impressions: im, indexDir: idx }), '', '没印象没亲近可说：不给');
  assert.equal(sanmeiPeopleBlock({ key: '', recent, ids, impressions: im, indexDir: idx }), '', '自己醒不给');
  ok('印象和亲近：私聊（家里人只说疙瘩 / 热乎）、小房子和外面的群（最近 15 句的人）都带；没东西可说就不给');
}

// ⑤ 睡着判醒：atMe 只算真 @ / 回复；小房子里聊到「三妹」不算叫，「三妹醒醒」算（sleep-stages 按「叫」的用法认）
{
  const base = { kind: 'group', uid: ids.sisterId, gid: HOUSE, ...ids, house: true };
  const chat = sleepStimOf({ ...base, atMe: false, text: '三妹今天去哪了' });
  assert.equal(isCall(textFlags(chat.text, chat.names), chat), false, '聊到她不算叫');
  const call = sleepStimOf({ ...base, atMe: false, text: '三妹醒醒' });
  assert.equal(isCall(textFlags(call.text, call.names), call), true, '叫她名字算叫');
  const at = sleepStimOf({ ...base, atMe: true, text: '看这个' });
  assert.equal(isCall(textFlags(at.text, at.names), at), true, '@ 她算叫');
  const src = fs.readFileSync(path.join(ROOT, 'sanmei', 'sanmei.mjs'), 'utf8');
  assert.ok(src.includes("awakeFor({ kind: 'group', uid, gid, atMe, text: t, by: who })") && !src.includes('atMe: called'), '群消息判醒传的是 seg.atMe（@ / 回复她），不是名字子串');
  ok('睡着判醒：只有真 @ / 回复算 atMe；名字按「叫」的用法认，聊到不算');
}

// ⑥ sanmei.mjs 接线：小房子里家里人的图带上、这批几条冲我来小房子也给、「群里不是每句都要接」小房子仍然不给、消息到了就记激素
{
  const src = fs.readFileSync(path.join(ROOT, 'sanmei', 'sanmei.mjs'), 'utf8');
  assert.ok(src.includes('schedule(key, why, called || (isHouse && family.has(uid)) ? images : [])'), '小房子里家里人发的图带上');
  assert.ok(src.includes('(isGroup || isHouse) && fresh.length > 0 ? batchDirectionFact('), '小房子也给「这批几条冲我来」');
  assert.ok(src.includes("if (isGroup) parts.push('[群里不是每句都要接；"), '「群里不是每句都要接」只给外面的群');
  assert.ok(src.includes('buildPrompt({ key, reason, isSelf, isGroup, isHouse,'), 'turn 把 isHouse 递给 buildPrompt');
  assert.equal((src.match(/\.\.\.hormoneIn\(/g) || []).length, 2, '私聊、群各一处到了就记激素');
  assert.ok(src.includes('recent: isSelf ? [] : hist(key)'), '脑子那几块拿得到这里的记录（印象 / 亲近要看最近谁说话）');
  ok('sanmei.mjs：小房子家里人的图、方向事实、到了就记激素、印象块拿得到记录');
}

// ⑦ 看护线：白珑也跑（夜里 experience-run 不再跳过她），数据源缺了照常跑完
{
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'experience-run.mjs'), 'utf8');
  assert.ok(src.includes("const cw = isSister ? 'sister' : isSanmei ? 'sanmei' : 'fish';"), '看护线按 sanmei 认她');
  assert.ok(!/careLine\?\.enabled !== false && !isSanmei/.test(src), '不再跳过白珑');
  const r = tmpRoot();
  const src2 = care.careSources(r, 'sanmei', { brainDir: path.join(r, 'sanmei', 'home', '脑子') });
  assert.equal(src2.stateDir, path.join(r, 'sanmei', 'state'), '她的信号在 sanmei/state');
  const res = care.runCareLine({ root: r, who: 'sanmei', name: '白珑', sources: src2, now: Date.parse('2026-12-16T06:00:00Z'), dry: true });
  assert.ok(res.bins === 0 && res.logged.length === 0, '什么都还没有：不报错、不记');
  assert.ok(!fs.existsSync(path.join(r, 'logs')), 'dry 不写');
  // 有激素、没身体核心 / 心情 / 余温：只按有的那几样算
  const stateDir = path.join(r, 'sanmei', 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  const t0 = Date.parse('2026-12-16T00:00:00Z');
  const rows = Array.from({ length: 12 }, (_, i) => JSON.stringify({ at: new Date(t0 + i * 20 * 60e3).toISOString(), asleep: false, lv: { stress: 0.1, satisfaction: 0.5 } })).join('\n');
  fs.writeFileSync(path.join(stateDir, 'hormones-sanmei.jsonl'), `${rows}\n`);
  const res2 = care.runCareLine({ root: r, who: 'sanmei', name: '白珑', sources: src2, now: t0 + 5 * 3600e3, dry: true });
  assert.ok(res2.bins > 0 && res2.logged.length === 0, `只有激素也能看（${res2.bins} 格），不难受不记`);
  ok('看护线：白珑夜里也跑；她缺的数据源那格不算，照常跑完');
}

console.log(`\n白珑补齐第二批：${passed} 组全过`);
