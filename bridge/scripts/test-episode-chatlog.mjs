// 从聊天记录抽「瞬间」（src/episode-chatlog.js、scripts/moments-run.mjs，2026-11-05）的测试：
//   ① 文件名 → 会话 key：两个人各自的写法（老大、姐姐 / 跟小鲸鱼、群名或群号、抖音、私聊），说说之类的不抽；
//   ② 一次交流：她连续说的几句聚成一次，中间有人插话就断开；前 10 分钟别人的话最多 6 句；
//   ③ 有分量才留：情绪词、老大连说、心情变动（每次只归给最近的一次交流）、她记过东西；平常的话不留；
//   ④ 已有瞬间的那几分钟跳过；会话满了不挤掉已有的；没变的文件不再看；7 位以上数字抹掉；
//   ⑤ 每晚整理（experience-run.mjs --night）里接上了。
// 全部用临时目录，不碰她们真的脑子。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatLogKey, readChatLog, extractChatLogEpisodes, extractChatLogDir } from '../src/episode-chatlog.js';
import { createEpisodeStore } from '../src/episodes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

// ① key
{
  const sis = { who: 'sister', ownerQQ: '111111', fishQQ: '222222', groupIds: { 小房子: '333333' } };
  assert.equal(chatLogKey('2026-11-05-老大.md', sis), 'private:111111');
  assert.equal(chatLogKey('2026-11-05.md', sis), 'private:222222', '姐姐跟小鲸鱼的私聊文件名不带后缀');
  assert.equal(chatLogKey('2026-11-05-群小房子.md', sis), 'group:333333');
  assert.equal(chatLogKey('2026-11-05-群444444.md', sis), 'group:444444', '群名就是群号的也认');
  assert.equal(chatLogKey('2026-11-05-群不认识.md', sis), '', '认不出的群不抽');
  assert.equal(chatLogKey('2026-11-05-说说.md', sis), '', '说说不抽');
  const wh = { who: 'whale', ownerQQ: '111111', sisterQQ: '555555', groupIds: { 小房子: '333333' }, peopleIds: { 阿明: '666666' } };
  assert.equal(chatLogKey('2026-11-05-老大.md', wh), 'private:111111');
  assert.equal(chatLogKey('2026-11-05-姐姐.md', wh), 'private:555555');
  assert.equal(chatLogKey('2026-11-05-抖音老大.md', wh), 'douyin:dm');
  assert.equal(chatLogKey('2026-11-05-抖音小米.md', wh), 'douyin:friend:小米');
  assert.equal(chatLogKey('2026-11-05-私聊阿明.md', wh), 'private:666666');
  assert.equal(chatLogKey('2026-11-05-私聊777777.md', wh), 'private:777777');
  assert.equal(chatLogKey('笔记.md', wh), '', '不是聊天记录的文件名不认');
  ok('文件名 → 会话 key：两个人各自的写法都认，说说和认不出的不抽');
}

const DAY = '2026-11-05';
const log = (rows) => `# 标题\n\n${rows.map(([hm, who, t]) => `- ${hm} **${who}**：${t}`).join('\n')}\n`;
const at = (hm) => Date.parse(`${DAY}T${hm}:00+08:00`);

// ② ③ 一次交流、有分量
{
  const lines = readChatLog(log([
    ['10:00', '小鲸鱼', '今天天气不错'], ['10:01', '姐姐', '嗯，出去走走'], ['10:01', '姐姐', '顺便买菜'],            // 平常的，不留
    ['10:20', '小鲸鱼', '我有点难过'], ['10:21', '姐姐', '抱抱，怎么了'],                                              // 情绪词
    ['10:22', '小鲸鱼', '没事了'], ['10:23', '姐姐', '那就好'],                                                       // 插话断开，平常的
  ]), DAY, 0);
  assert.equal(lines.length, 7);
  const eps = extractChatLogEpisodes(lines, { key: 'private:2', selfNames: ['姐姐'], ownerKey: 'private:1' });
  assert.equal(eps.length, 1, '只留有分量的那一次');
  assert.deepEqual(eps[0].them, ['小鲸鱼：我有点难过']);
  assert.deepEqual(eps[0].me, ['抱抱，怎么了']);
  assert.ok(eps[0].tags.includes('聊天记录') && eps[0].tags.includes('有情绪') && eps[0].source === 'extract' && eps[0].inner === '');
  assert.equal(eps[0].at, at('10:21'));
  ok('一次交流：连说的聚一起、有人插话就断；平常的话不留，带情绪词的留');
}
{
  const owner = readChatLog(log([['09:00', '老大', '在吗'], ['09:01', '老大', '我回来了'], ['09:02', '姐姐', '在，欢迎回来']]), DAY, 0);
  const e1 = extractChatLogEpisodes(owner, { key: 'private:1', selfNames: ['姐姐'], ownerKey: 'private:1' });
  assert.equal(e1.length, 1); assert.ok(e1[0].tags.includes('主人连说') && e1[0].who === '主人');
  const anchored = extractChatLogEpisodes(readChatLog(log([['11:00', '小鲸鱼', '吃了吗'], ['11:01', '姐姐', '吃了']]), DAY, 0), { key: 'private:2', selfNames: ['姐姐'], anchors: [at('11:03')] });
  assert.ok(anchored.length === 1 && anchored[0].tags.includes('记过'), '前后 5 分钟她记过东西就留');
  // 心情变动只归给最近的那一次交流
  const busy = readChatLog(log([['12:00', '姐姐', '一'], ['12:04', '小鲸鱼', '嗯'], ['12:05', '姐姐', '二'], ['12:08', '小鲸鱼', '嗯'], ['12:09', '姐姐', '三']]), DAY, 0);
  const tl = [{ at: at('12:05') + 20e3, mood: 80, delta: 5, dims: { happy: 10 }, dimsDelta: { happy: 6 } }];
  const em = extractChatLogEpisodes(busy, { key: 'group:3', selfNames: ['姐姐'], moodTimeline: tl });
  assert.equal(em.length, 1, '一次心情变动只算一次交流（不把前后十分钟的每句都算上）');
  assert.deepEqual(em[0].me, ['二']); assert.ok(em[0].tags.includes('心情波动') && em[0].mood && em[0].mood.d === 5);
  ok('有分量：老大连说、她记过东西、心情变动（只归给最近的那一次交流）');
}

// ④ 跳过已有的、不挤掉、增量、抹号
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ep-chatlog-'));
  try {
    const logs = path.join(tmp, '聊天记录'), moments = path.join(tmp, '瞬间');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(logs, `${DAY}-老大.md`), log([['20:00', '老大', '对不起，号是 13800138000'], ['20:01', '姐姐', '没事，别难过']]));
    fs.writeFileSync(path.join(logs, `${DAY}.md`), log([['21:00', '小鲸鱼', '想你了'], ['21:01', '姐姐', '我也想你']]));
    const store = createEpisodeStore({ dir: moments, ownerKey: 'private:1' });
    store.append({ key: 'private:2', at: at('21:02'), them: ['小鲸鱼：别的'], me: ['已有的瞬间'], source: 'live' });
    const env = { chatLogsDir: logs, store, indexFile: path.join(moments, '聊天记录抽过.json'), ctx: { who: 'sister', ownerQQ: '1', fishQQ: '2', skewMs: 0 }, selfNames: ['姐姐'], ownerKey: 'private:1' };
    const r1 = extractChatLogDir(env);
    assert.equal(r1.appended, 1, '老大那段加进来；跟小鲸鱼那段那几分钟已经有瞬间，跳过');
    const owner = store.list('private:1');
    assert.equal(owner.length, 1); assert.ok(!/\d{7,}/.test(JSON.stringify([...owner[0].them, ...owner[0].me])) && owner[0].them[0].includes('…'), '7 位以上数字抹掉');
    assert.equal(store.list('private:2').length, 1, '已有的那条没被挤、没重复');
    const r2 = extractChatLogDir(env);
    assert.equal(r2.files, 0); assert.equal(r2.skipped, 2, '没变的文件不再看');
    // 满了不挤
    fs.appendFileSync(path.join(logs, `${DAY}-老大.md`), log([['22:00', '老大', '哭了'], ['22:01', '姐姐', '抱抱']]).split('\n').slice(2).join('\n'));
    const r3 = extractChatLogDir({ ...env, perKey: 1 });
    assert.equal(r3.appended, 0); assert.ok(r3.full >= 1, '会话满了就不加'); assert.equal(store.list('private:1').length, 1);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  ok('已有瞬间的那几分钟跳过、满了不挤掉已有的、没变的文件不再看、抹号');
}

// ⑤ 接线
{
  const run = fs.readFileSync(path.join(ROOT, 'scripts', 'experience-run.mjs'), 'utf8');
  assert.ok(run.includes("import { runMoments } from './moments-run.mjs'") && /if \(flag\('--night'\)\) \{\n  try \{ const r = runMoments\(ROOT, who, \{ night: true \}\)/.test(run), '每晚整理时两个人都抽（跟经历库开不开无关）');
  assert.ok(run.indexOf('runMoments(ROOT') < run.indexOf("if (ec.enabled === false)"), '在「经历库关了就退」之前');
  const mr = fs.readFileSync(path.join(ROOT, 'scripts', 'moments-run.mjs'), 'utf8');
  assert.ok(mr.includes("selfNames: isSister ? ['姐姐', '克劳德姐姐', '克劳德'] : ['小鲸鱼']"), '两个人都认');
  ok('每晚整理里接上了，两个人同一套');
}

console.log(`\n${passed} 组全过`);
