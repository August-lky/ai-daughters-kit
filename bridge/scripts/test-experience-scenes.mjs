// 这段日子（src/experience-scenes.js，分层记忆 L2，2026-11-05 影子）：热度、解析、每周整理、每晚就近归、合并、满 15 个并最冷的、报告。
// 模型和向量都是假的，全写进临时目录，不碰她们真的脑子。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as E from '../src/experience.js';
import * as S from '../src/experience-scenes.js';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `scenes-${p}-`));
const NOW = Date.parse('2026-11-05T23:30:00+08:00');
const DAY = 86400e3;

// 假向量：按关键字落在几根轴上
const KEYS = ['灯', '茶', '棋', '流星'];
const vecOf = (s) => { const v = KEYS.map((k) => (String(s).includes(k) ? 1 : 0)); v.push(0.05); const n = Math.hypot(...v); return v.map((x) => x / n); };
function seed(dir, rows) {
  const st = E.createExperienceStore(dir, { now: () => NOW });
  const ids = rows.map(([summary, times = ['2026-11-05 10:00'], weight = 40]) => {
    const it = st.add({ type: '事', weight, scene: null, summary, who: [], refs: [{ file: 'x.md', line: 1 }], times }, '假');
    st.setVector(it, vecOf(summary));
    return it.id;
  });
  st.saveVectors();
  return ids;
}
const noChat = async () => { throw new Error('不该调模型'); };

{
  const it = { weight: 100, times: ['2026-11-05 23:30'] };
  assert.equal(S.sceneHeat([it], NOW), 1);
  assert.equal(S.sceneHeat([{ weight: 100, times: ['2026-10-22 23:30'] }], NOW), 0.5, '14 天减半');
  assert.equal(S.sceneHeat([{ weight: 50, times: ['2026-11-05 23:30', '2026-11-05 23:30'] }], NOW), 1, '发生几次算几次');
  ok('热度：轻重 × 半衰 14 天，现算');
}
{
  const plan = S.parseWeekly({ scenes: [
    { from: [], name: '守灯', summary: '我守灯', add: ['e_1', 'e_2', 'e_9'] },
    { from: [], name: '只一条', add: ['e_3'] },
    { from: ['s_a', 's_zz'], name: '下午茶', add: ['e_1', 'e_4'] },
    { from: ['s_a'], name: '又用 s_a', add: ['e_5', 'e_6'] }
  ] }, { sceneIds: new Set(['s_a', 's_b']), pendingIds: new Set(['e_1', 'e_2', 'e_3', 'e_4', 'e_5', 'e_6']) });
  assert.deepEqual(plan.map((p) => [p.from, p.name, p.add]), [[[], '守灯', ['e_1', 'e_2']], [['s_a'], '下午茶', ['e_4']], [[], '又用 s_a', ['e_5', 'e_6']]]);
  ok('解析每周整理：编号对不上的丢掉，新场景至少两条，一条经历只归一处，一个旧场景只用一次');
}

const weeklyFake = (plan) => { const fn = async (system, user) => { fn.calls.push(user); return { data: typeof plan === 'function' ? plan(user) : plan, usage: { input: 10, output: 5 } }; }; fn.calls = []; return fn; };
const dir = tmp('main');
const ids = seed(dir, [['我守灯到天亮'], ['我又守了一回灯', ['2026-11-04 22:00']], ['我给姐姐泡茶'], ['我们喝下午茶'], ['我跟姐姐下棋'], ['我一个人看海']]);
{
  const chat = weeklyFake({ scenes: [{ from: [], name: '守灯', summary: '这段日子我常守灯', add: [ids[0], ids[1]] }, { from: [], name: '下午茶', summary: '跟姐姐喝茶', add: [ids[2], ids[3]] }] });
  const s = await S.runScenes({ brainDir: dir, selfName: '小鲸鱼', chat, weekly: true, by: '假', now: () => NOW });
  assert.equal(chat.calls.length, 1);
  assert.match(chat.calls[0], /还没归的经历/);
  assert.ok(!chat.calls[0].includes('x.md'), '只给 L1 的话，不给原话出处');
  assert.equal(s.created, 2);
  assert.equal(s.assigned, 4);
  assert.equal(s.scenes, 2);
  assert.equal(s.unassigned, 2, '零散的留着');
  const l1 = E.createExperienceStore(dir);
  const lamp = S.createSceneStore(dir).current().find((x) => x.name === '守灯');
  assert.equal(l1.items.get(ids[0]).scene, lamp.id);
  assert.equal(l1.items.get(ids[0]).v, 1, '填场景不升经历的版本');
  const age = (NOW - Date.parse('2026-11-04T22:00:00+08:00')) / DAY;
  assert.equal(lamp.heat, Math.round((0.4 * 0.5 ** ((NOW - Date.parse('2026-11-05T10:00:00+08:00')) / DAY / 14) + 0.4 * 0.5 ** (age / 14)) * 100) / 100);
  assert.equal(lamp.lastAt, '2026-11-05 10:00');
  const st = JSON.parse(fs.readFileSync(S.scenePaths(dir).state, 'utf8'));
  assert.equal(st.lastWeeklyAt, NOW);
  ok('每周整理：调模型建场景，经历填上 scene（版本不变），零散的留着，记下这周整理过了');
}
{
  const [newLamp, far] = seed(dir, [['今晚又守灯'], ['我学了一首歌']]);
  const s = await S.runScenes({ brainDir: dir, selfName: '小鲸鱼', chat: noChat, now: () => NOW + DAY });
  assert.equal(s.weekly, false, '不到 7 天不调模型');
  assert.equal(s.assignedNightly, 1);
  const l1 = E.createExperienceStore(dir);
  const lamp = S.createSceneStore(dir).current().find((x) => x.name === '守灯');
  assert.equal(l1.items.get(newLamp).scene, lamp.id, '够近就归');
  assert.equal(l1.items.get(far).scene, null, '不够近先空着');
  assert.ok(lamp.members.includes(newLamp));
  ok('每晚：不调模型，够近的就近归、不够近的空着');
}
{
  const ss = S.createSceneStore(dir);
  const [lamp, tea] = ['守灯', '下午茶'].map((n) => ss.current().find((x) => x.name === n));
  const chat = weeklyFake({ scenes: [{ from: [lamp.id, tea.id], name: '灯室里的日子', summary: '守灯和喝茶都在灯室', add: [] }] });
  const s = await S.runScenes({ brainDir: dir, selfName: '小鲸鱼', chat, now: () => NOW + 8 * DAY });
  assert.equal(s.weekly, true, '满 7 天自己做每周整理');
  assert.equal(s.merged, 1);
  const after = S.createSceneStore(dir);
  assert.equal(after.current().length, 1);
  const kept = after.scenes.get(lamp.id);
  assert.equal(kept.name, '灯室里的日子');
  assert.equal(kept.v, lamp.v + 1);
  assert.equal(after.scenes.get(tea.id).dissolved, true);
  assert.equal(E.createExperienceStore(dir).items.get(ids[2]).scene, lamp.id, '并掉的场景里的经历跟着走');
  const lines = fs.readFileSync(S.scenePaths(dir).log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.id === tea.id);
  assert.equal(lines[0].op, 'add', '旧版本留着，只加不改');
  ok('合并：版本 +1、改名，被并的留一行 dissolved，经历跟着走');
}
{
  const d2 = tmp('cap');
  const rows = Array.from({ length: 17 }, (_, i) => [`第${i}件事${i % 2 ? '灯' : '茶'}`, [`2026-11-${String(5 - (i % 5)).padStart(2, '0')} 10:00`], 10 + i * 5]);
  const ids2 = seed(d2, rows);
  const ids3 = seed(d2, rows); // 新场景至少两条：两份一样的经历配成一对，造 17 个
  const pairs = ids2.map((id, i) => ({ from: [], name: `场景${i}`, summary: '…', add: [id, ids3[i]] }));
  const s = await S.runScenes({ brainDir: d2, selfName: '姐姐', chat: weeklyFake({ scenes: pairs }), weekly: true, now: () => NOW });
  assert.equal(s.created, 17);
  assert.equal(s.capped, 2);
  assert.equal(s.scenes, 15, '最多 15 个');
  const ss = S.createSceneStore(d2);
  const gone = [...ss.scenes.values()].filter((x) => x.dissolved);
  assert.deepEqual(gone.map((x) => x.name).sort(), ['场景0', '场景1'], '先并最冷的（轻重最小的）');
  ok('满 15 个：先把最冷的并进离它最近的');
}
{
  const s = await S.runScenes({ brainDir: tmp('fail'), selfName: '小鲸鱼', chat: async () => { throw new Error('挂了'); }, weekly: true, now: () => NOW });
  assert.equal(s.calls, 0, '没有经历就不调');
  const d3 = tmp('fail2');
  seed(d3, [['我守灯'], ['又守灯']]);
  const s2 = await S.runScenes({ brainDir: d3, selfName: '小鲸鱼', chat: async () => { throw new Error('挂了'); }, weekly: true, maxCalls: 1, now: () => NOW });
  assert.equal(s2.failed.length, 1);
  assert.equal(fs.existsSync(S.scenePaths(d3).state), false, '整个没成就不记「这周整理过了」，下回再来');
  ok('没有经历不调模型；整理失败不记这周做过');
}
{
  const md = S.renderScenesReport('2026-11-05', { whale: { selfName: '小鲸鱼', weekly: true, calls: 1, created: 1, updated: 0, merged: 1, capped: 0, assigned: 4, assignedNightly: 1, scenes: 1, unassigned: 3, failed: [] } }, { brainDirs: { whale: dir }, rand: () => 0 });
  assert.match(md, /## 小鲸鱼/);
  assert.match(md, /\*\*灯室里的日子\*\*/);
  const sampleLines = md.split('\n').filter((l) => l.startsWith('   - ['));
  assert.equal(sampleLines.length, 3, '每个场景抽 3 条');
  ok('报告：场景按热度排，每个抽 3 条');
}

console.log(`\n这段日子：${passed} 组全过`);
