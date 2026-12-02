// 2026-11-26 经历层进提示（src/experience-recall.js）：按这一轮的话挑经历；谁在看按发到哪算——朋友的只在老大私聊，私聊的标注不过滤；带过不再带。
// 临时目录、假向量，不碰真脑子、不连记忆服务。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createExperienceStore } from '../src/experience.js';
import { createExperienceRecall, experienceLine, pickExperiences } from '../src/experience-recall.js';

let n = 0;
const t = async (name, fn) => { await fn(); n += 1; console.log('ok', name); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-recall-'));
const brain = path.join(root, '家', '小鲸鱼', '脑子');
const chat = path.join(root, '家', '小鲸鱼', '聊天记录');
fs.mkdirSync(chat, { recursive: true });
const rel = (f) => path.relative(root, path.join(chat, f)).replaceAll('\\', '/');
const V = { 守灯: [1, 0, 0, 0], 下棋: [0, 1, 0, 0], 秘密: [0.9, 0.1, 0, 0], 远: [0, 0, 1, 0] };
const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };

const store = createExperienceStore(brain);
const add = (summary, file, vec, time = '2026-11-20 21:00') => {
  fs.writeFileSync(path.join(chat, file), '- 21:00 **小鲸鱼**：嗯\n');
  const it = store.add({ type: '事', weight: 50, summary, who: [], refs: [{ file: rel(file), line: 1 }], times: [time] }, 'test');
  store.setVector(it, norm(vec));

  return it;
};
const lamp = add('我和姐姐说好今晚我守前半夜的灯', '2026-11-20-老大.md', V.守灯);
const chess = add('跟姐姐下棋又输了，碗我洗', '2026-11-21-群小房子.md', V.下棋, '2026-11-21 15:00');
const friend = add('群友462私下跟我说了她要搬家', '2026-11-22-抖音群友462.md', V.秘密, '2026-11-22 10:00');
add('跟这一轮没关系的事', '2026-11-22-群小房子.md', V.远);
store.saveVectors();
const embed = async (texts) => texts.map((q) => norm(q.includes('灯') ? V.守灯 : q.includes('棋') ? V.下棋 : V.远));

await t('挑最近的；不够近的不带；老大私聊里朋友私下说的也能想起', async () => {
  const r = createExperienceRecall(brain, { root, embed });
  assert.equal(r.size(), 4);
  const out = await r.take({ query: '今晚谁守灯', viewer: { ownerPrivate: true, session: '老大' }, seenKey: 's1' });
  assert.match(out, /^【想起经历过的】/);
  assert.match(out, /11-20 我和姐姐说好今晚我守前半夜的灯/);
  assert.match(out, /群友462私下跟我说了她要搬家（抖音朋友私下说的）/, '老大私聊里带，标出来');
  assert.doesNotMatch(out, /下棋|没关系/);
  assert.doesNotMatch(out, /守前半夜的灯（私聊里的）/, '老大私聊里自己的私聊不用标');
});

await t('群里：朋友私下说的不带（唯一的例外）；私聊的照样带、标「私聊里的」', async () => {
  const r = createExperienceRecall(brain, { root, embed });
  const out = await r.take({ query: '今晚谁守灯', viewer: { ownerPrivate: false, session: '群小房子' }, seenKey: 'g' });
  assert.match(out, /守前半夜的灯（私聊里的）/);
  assert.doesNotMatch(out, /群友462/);
});

await t('同一个会话带过的不再带；换了会话重新能带', async () => {
  const r = createExperienceRecall(brain, { root, embed });
  const v = { ownerPrivate: true, session: '老大' };
  assert.match(await r.take({ query: '下棋', viewer: v, seenKey: 'a' }), /下棋又输了/);
  assert.equal(await r.take({ query: '下棋', viewer: v, seenKey: 'a' }), '');
  assert.match(await r.take({ query: '下棋', viewer: v, seenKey: 'b' }), /下棋又输了/);
});

await t('记忆服务问不到、没话、没经历库：都不带，不抛', async () => {
  assert.equal(await createExperienceRecall(brain, { root, embed: async () => null }).take({ query: '守灯', viewer: {} }), '');
  assert.equal(await createExperienceRecall(brain, { root, embed }).take({ query: '  ', viewer: {} }), '');
  assert.equal(await createExperienceRecall(path.join(root, '没有'), { root, embed }).take({ query: '守灯', viewer: {} }), '');
});

await t('一行：日子 + 概括（长数字抹掉、太长截断）+ 标注', () => {
  assert.equal(experienceLine({ summary: '加了 9876543210 好友', times: ['2026-11-26 09:00'] }, '私聊里的'), '· 11-26 加了 98… 好友（私聊里的）');
  assert.ok(experienceLine({ summary: '长'.repeat(200), times: [] }).length < 100);
  assert.equal(pickExperiences([1, 0], [{ id: 'x', vec: [1, 0], scope: { level: 'friend' } }], { ownerPrivate: false }).length, 0);
  void lamp; void chess; void friend;
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`想起经历过的：${n} 组全过`);
