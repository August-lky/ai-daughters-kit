// 控制台「新器官」（2026-10-30）：身体 vitals / 神经 nerves / 关系 bonds / 睡眠和梦 sleep 四块（src/daughters-organs.js）。
// 全部用临时目录里造的假快照 + 127.0.0.1 上随机端口的假记忆服务；不碰活的桥接、姐姐进程、DSH、记忆服务、config.json，不起浏览器。
// 覆盖：缺文件、正常数据、读不出来的文件、号码打码、亲近度不给 id、接口要令牌、记忆服务旧版本 / 没开时的退路、页面和源码约束；
// 另外用真的 body / nerves / mind 影子模块在临时目录里存一份快照，确认读得通（格式对得上）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains } from '../src/brains.js';
import { createDaughtersData } from '../src/daughters-data.js';
import { createDaughtersConsole } from '../src/daughters-console.js';
import { NO_DATA, createOrgans, maskDeep } from '../src/daughters-organs.js';
import { createBodyShadow } from '../src/body-shadow.js';
import { createNerveShadow } from '../src/nerves.js';
import { createMindShadow } from '../src/mind-shadow.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'daughters-organs-'));
const TOKEN = 'test-token-0123456789abcdef';
const T0 = Date.parse('2026-10-30T02:00:00Z'); // 假的“本机现在”
const NUM = '10178'; // 假号码，用来查打码
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)); };

/** 一个返回值里所有的字符串（含键名），用来查有没有漏打码的号码。 */
const strings = (v, out = []) => {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }

  return out;
};

const noRawNumber = (v, what) => assert.ok(strings(v).every((s) => !/\d{5,}/.test(s)), `${what}：字符串里不能留五位以上的数字`);

const work = tmp();
const brains = createBrains(path.join(work, 'qq'));
const stateDir = path.join(work, 'state');
const sisterState = path.join(work, 'sister-state');
fs.mkdirSync(stateDir, { recursive: true });
fs.mkdirSync(sisterState, { recursive: true });
const stateDirOf = (who) => (who === 'fish' ? stateDir : sisterState);
const idx = (id) => brains.brainOf(id).indexDir;

// ── 假快照 ──────────────────────────────────────────────────────────────────
const ramp = (a, b, n = 130) => Array.from({ length: n }, (_, i) => Math.round((a + (b - a) * i / (n - 1)) * 1000) / 1000);
const bodySnap = {
  v: 1, who: 'fish', at: new Date(T0).toISOString(),
  now: {
    wave: { v: 1, kind: 'brainwave', asleep: false, stage: 'alpha', label: 'α 放松', stageMin: 12.34, bands: { delta: 0.08, theta: 0.14, alpha: 0.52, beta: 0.19, gamma: 0.07 }, can: { replay: false, dream: false, wander: true, focus: false, interrupt: true }, interruptibility: 0.7, sleep: null, lastNight: null },
    heart: { v: 1, kind: 'arousal', bpm: 72, arousal: 0.31, hrvMs: 55, chronic: 0.12, recoveryMin: 9.5, push: { stressPerHour: 0.01 }, lastSrc: '' },
    load: { v: 1, kind: 'load', load: 0.42, bp: { sys: 118, dia: 76 }, trend: { perDay: 0.05, label: 'rising' }, mult: { recovery: 1 }, hist: [0.4, 0.41], days: 3.5 },
    energy: { v: 1, kind: 'energy', energy: 0.63, idleMin: 4, tired: false },
    sick: { v: 1, kind: 'sickness', discomfort: 0.12, inflame: 0.05, phase: 'well', causes: [{ key: 'tool', label: '工具老出错', level: 0.1 }, { key: 'model', label: '脑子那边报错', level: 0.07 }], netDown: false }
  },
  organs: { wave: { secret: '内部状态不该出现' } },
  pos: { x: 1 },
  recent: { bpm: ramp(60, 90), arousal: ramp(0.1, 0.4), energy: ramp(0.9, 0.5), discomfort: ramp(0, 0.2), stage: Array.from({length: 130}).fill('alpha') }
};
const bodyLogLine = { at: new Date(T0).toISOString(), felt: { wave: '脑子有点放空。', heart: '', load: '最近有点累着。', energy: '精力不错。', sick: `有点不得劲，像${NUM}号窗口一直报错。` } };

const topo = {
  version: 'v1',
  nodes: [
    { id: 'amygdala', label: '杏仁核（一紧、警觉）', group: '边缘系统', base: 0.08, xy: [58, 54] },
    { id: 'nacc', label: '伏隔核（高兴、盼头）', group: '奖赏与基底节', base: 0.1, xy: [74, 52] },
    { id: 'acc', label: '前扣带回（冲突、被冷落的疼）', group: '皮层', base: 0.1, xy: [72, 26] },
    { id: 'thalamus', label: '丘脑（感觉中继，低路岔口）', group: '丘脑', base: 0.1, xy: [50, 38] },
    { id: 'heart', label: '心脏（心跳快慢）', group: '身体', base: 0.3, xy: [42, 92] },
    ...Array.from({ length: 6 }, (_, i) => ({ id: `n${i}`, label: `节点${i}（说明）`, group: '皮层', base: 0.1, xy: [10 + i * 5, 10 + i * 3] }))
  ],
  edges: [],
  modulators: [{ id: 'dopamine', label: '多巴胺', source: 'vta', gain: {} }, { id: 'oxytocin', label: '催产素', source: 'hypothalamus', gain: {} }],
  slots: {}
};
const nodeAct = Object.fromEntries(topo.nodes.map((n, i) => [n.id, { a: Math.round((n.base + (i % 5) * 0.1) * 1000) / 1000, g: 1, inh: i === 2 ? 0.2 : 0 }]));
const nervesSnap = {
  v: 1, who: 'fish', t: T0, asleep: false, at: new Date(T0).toISOString(), bj: '2026-10-30 10:00',
  nodes: nodeAct,
  mods: { melatonin: 0.1, dopamine: 0.4, cortisol: 0.2, serotonin: 0.5, oxytocin: 0.35, acetylcholine: 0.3, norepinephrine: 0.25 },
  pulses: Array.from({ length: 25 }, (_, i) => ({
    n: i + 1, f: i === 0 ? 'self' : (i % 2 ? 'thalamus' : 'acc'), t: i % 3 ? 'amygdala' : 'nacc', em: T0 - 1000 * (25 - i), ar: T0 - 900 * (25 - i), s: 0.1 + i * 0.03, sg: i % 4 === 0 ? -1 : 1,
    ...(i % 5 === 0 ? { src: 'sister' } : (i % 5 === 1 ? { src: 'owner', cond: true } : {}))
  })),
  inFlight: [], learned: Array.from({ length: 12 }, (_, i) => ({ feat: i === 3 ? `人:${NUM}` : `词:词${i}`, to: i % 2 ? 'acc' : 'nacc', w: 0.05 + i * 0.04, n: 1 + i })),
  windows: 0, pending: [], dropped: 0, topoVersion: 'v1'
};

const mindSnap = {
  v: 1, who: 'fish', name: '小鲸鱼', shadow: true, at: '2026-10-30 10:00', updatedAt: new Date(T0).toISOString(),
  bonds: {
    persona: 'fish', count: 14, closest: '老大', closestOutside: '阿花',
    people: [
      ...Array.from({ length: 10 }, (_, i) => ({ id: `fp${i}abcdefgh`, name: i === 4 ? `阿花${NUM}` : `朋友${i}`, kind: i === 0 ? 'family' : 'friend', familiarity: 0.3, closeness: 0.9 - i * 0.07, trust: 0.6, hurt: i === 2 ? 0.3 : 0, count: 20 + i, lastAt: '10-30 09:00', felt: i === 4 ? `最近跟阿花${NUM}处得挺好。` : '' })),
      { id: 'zzzzzzzzzz', name: '', kind: 'friend', familiarity: 0.2, closeness: 0.95, trust: 0.5, hurt: 0, count: 3, lastAt: '10-30 08:00', felt: '' }
    ]
  },
  contagion: {
    persona: 'fish', at: '2026-10-30 10:00', push: { valence: 0.1, arousal: 0.1 }, strongest: '小房子',
    groups: [{ id: 'gid0000001', name: `群${NUM}`, label: '热闹开心', joy: 0.4, hostility: 0.02, liveliness: 0.7, calm: 0.2, speakers: 4, n: 30, rate: 1.2, push: { valence: 0.12, arousal: 0.2 }, lastAt: '10-30 09:50' },
      { id: 'gid0000002', name: '小房子', label: '平静', joy: 0.1, hostility: 0, liveliness: 0.2, calm: 0.8, speakers: 2, n: 5, rate: 0.1, push: { valence: 0, arousal: 0 }, lastAt: '10-30 09:00' }]
  },
  wander: {
    persona: 'fish', at: '2026-10-30 10:00', today: 3, nextAt: '10-30 11:20',
    walks: [{ id: 'w1', at: '10-30 09:00', steps: [{ id: 'm1', label: '那次下雨', via: '', private: true }, { id: 'm2', label: '一首歌', via: '意思挺像', private: false }, { id: 'm3', label: '周末', via: '提到', private: false }], thought: { line: '想到「那次下雨」，又想到「周末」（意思挺像）' } },
      { id: 'w0', at: '10-30 07:00', steps: [{ id: 'm4', label: '早饭', via: '' }], thought: null }],
    lastThought: { at: '10-30 09:00', pieces: [{ label: '那次下雨', private: true }, { label: '周末', private: false }], link: { type: 'semantic', label: '意思挺像' }, line: '想到「那次下雨」，又想到「周末」（意思挺像）' }
  },
  practice: { persona: 'fish', at: '2026-10-30 10:00', best: '读谱', skills: [{ skill: 'score', label: '读谱', level: 0.7, peak: 0.8, sessions: 5, calls: 9, lastAt: '10-30 08:00', felt: '这个我熟' }, { skill: 'novel', label: '写书', level: 0.2, peak: 0.4, sessions: 2, calls: 3, lastAt: '10-20 08:00', felt: '有点生疏了' }] },
  felt: { bonds: `最近跟阿花${NUM}处得挺好。`, contagion: '', wander: '刚才发了会儿呆。', practice: '读谱这个我熟。' },
  idleMin: 3, asleep: false, pulses: [], graphFrom: ''
};

write(path.join(stateDir, 'body-fish.json'), bodySnap);
write(path.join(stateDir, 'body-fish.jsonl'), `${JSON.stringify({ ...bodyLogLine, felt: { ...bodyLogLine.felt, wave: '更早的一句' } })}\n${JSON.stringify(bodyLogLine)}\n{"半截的行`);
write(path.join(stateDir, 'nerves-fish.json'), nervesSnap);
write(path.join(stateDir, 'nerves-topology-fish.json'), topo);
write(path.join(stateDir, 'mind-fish.json'), mindSnap);
// 姐姐这边：一个快照都没有（刚接上）

let nowMs = T0 + 3 * 60e3;
const organs = createOrgans({ brains, stateDirOf, now: () => nowMs, memoryPort: 1, sleepCacheMs: 0 });

// ① 缺文件
{
  for (const k of ['vitals', 'nerves', 'bonds']) {
    const r = organs[k].read('sister');
    assert.equal(r.ok, false, `${k}：没有快照不是错误，只是没有数据`);
    assert.equal(r.missing, true);
    assert.equal(r.reason, NO_DATA, `${k}：显示统一的那句话`);
  }

  assert.equal(NO_DATA, '还没有数据（刚接上，重启后开始记）');
  const badDir = tmp(); // 一个截断的坏文件
  write(path.join(badDir, 'mind-sister.json'), '{"v":1,"bonds":');
  const bad = createOrgans({ brains, stateDirOf: () => badDir, now: () => nowMs, memoryPort: 1 }).bonds.read('sister');
  fs.rmSync(badDir, { recursive: true, force: true });
  assert.equal(bad.ok, false); assert.notEqual(bad.missing, true); assert.match(bad.reason, /^暂时读不到：/);
  assert.equal(organs.vitals.read('nobody').ok, false, 'who 不对不抛错');
  ok('缺文件：身体 / 神经 / 关系都回「还没有数据（刚接上，重启后开始记）」，坏文件回「暂时读不到」，都不抛错');
}

// ② 身体
{
  const r = organs.vitals.read('fish');
  assert.equal(r.ok, true);
  assert.equal(r.source, 'body-fish.json'); assert.equal(r.updatedAt, T0); assert.equal(r.stale, false);
  assert.deepEqual([r.heart.bpm, r.heart.arousal, r.heart.hrvMs], [72, 0.31, 55]);
  assert.equal(r.wave.label, 'α 放松'); assert.equal(r.wave.stageMin, 12.3);
  assert.deepEqual(Object.keys(r.wave.bands), ['delta', 'theta', 'alpha', 'beta', 'gamma'], '五个频段');
  assert.deepEqual(r.wave.can, { replay: false, dream: false, wander: true, focus: false, interrupt: true }, 'can 里每项能不能做');
  assert.deepEqual(r.load.bp, { sys: 118, dia: 76 }); assert.equal(r.load.load, 0.42); assert.deepEqual(r.load.trend, { label: 'rising', perDay: 0.05 });
  assert.equal(r.energy.energy, 0.63);
  assert.equal(r.sick.discomfort, 0.12); assert.equal(r.sick.phase, 'well'); assert.deepEqual(r.sick.causes.map((c) => c.label), ['工具老出错', '脑子那边报错']);
  assert.equal(r.recent.bpm.length, 120, '最近两小时：每分钟一点，最多 120 个'); assert.equal(r.recent.bpm.at(-1), 90); assert.equal(r.recent.energy.at(-1), 0.5);
  assert.equal(r.recent.stepMs, 60e3); assert.equal(r.recent.endAt, T0);
  assert.equal(r.felt.wave, '脑子有点放空。', '体感句：快照里没有，取日志最后一行（半截的行跳过）');
  assert.equal(r.felt.load, '最近有点累着。');
  assert.ok(!JSON.stringify(r).includes('内部状态不该出现'), '器官内部状态（organs）不往外给');
  noRawNumber(r, '身体'); assert.ok(r.felt.sick.includes('••••••0671'), '体感句里的号码打码，只留末四位');
  nowMs = T0 + 30 * 60e3;
  assert.equal(organs.vitals.read('fish').stale, true, '半小时没更新 → stale');
  nowMs = T0 + 3 * 60e3;
  write(path.join(stateDir, 'body-fish.json'), { ...bodySnap, felt: { wave: '文件里自带的', heart: '心跳有点快。' } });
  assert.equal(organs.vitals.read('fish').felt.heart, '心跳有点快。', '快照文件里自带 felt 就用它');
  write(path.join(stateDir, 'body-fish.json'), bodySnap);
  ok('身体：心率 / 脑电波五频段和 can / 负荷血压趋势 / 精力 / 不适病因 / 体感句 / 两小时曲线，号码打码，内部状态不外传');
}

// ③ 神经
{
  const r = organs.nerves.read('fish');
  assert.equal(r.ok, true); assert.equal(r.hasTopology, true);
  assert.deepEqual(r.mods.map((m) => m.id), ['dopamine', 'norepinephrine', 'serotonin', 'oxytocin', 'cortisol', 'acetylcholine', 'melatonin'], '7 种调质，固定顺序');
  assert.equal(r.mods[0].name, '多巴胺'); assert.equal(r.mods[1].name, '去甲肾上腺素', '拓扑里没有的用内置中文名');
  assert.equal(r.learned.length, 10, '学来的线显示前 10'); assert.ok(r.learned.every((x, i, a) => i === 0 || a[i - 1].w >= x.w), '按粗细排序');
  assert.equal(r.learned[0].w, 0.49); assert.ok(['伏隔核', '前扣带回'].includes(r.learned[0].toName), '感受节点用中文名（括号里的说明去掉）');
  assert.equal(r.pulses.length, 20, '脉冲倒序显示前 20 条'); assert.equal(r.pulses[0].at, T0 - 900, '最新的在最前');
  assert.ok(r.pulses.every((p) => p.fromName && p.toName && p.toName !== p.to));
  const self = r.pulses.find((p) => p.from === 'self'); assert.equal(self, undefined, '25 条里最早的（self）被挤出去了');
  const p4 = r.pulses.find((p) => p.src === '姐姐'); assert.ok(p4, '来源 sister 对小鲸鱼来说是「姐姐」');
  assert.ok(r.pulses.find((p) => p.src === '老大' && p.cond), '学来的线 cond 标出来'); assert.ok(r.pulses.some((p) => p.sign === -1) && r.pulses.some((p) => p.sign === 1), '兴奋 / 抑制都有');
  assert.equal(r.top.length, 8); assert.ok(r.top.every((x, i, a) => i === 0 || a[i - 1].a >= x.a), '活动度最高的前 8 个，从高到低');
  assert.ok(r.top.every((x) => x.name && !/[（）]/.test(x.name)));
  assert.equal(r.graph.nodes.length, topo.nodes.length); assert.deepEqual(r.graph.nodes.find((x) => x.id === 'heart').xy, [42, 92]);
  assert.ok(r.graph.lines.length > 0 && r.graph.lines.length <= 12 && r.graph.lines.every((l) => r.graph.nodes.some((n) => n.id === l.from) && r.graph.nodes.some((n) => n.id === l.to)), '画线只用两头都有坐标的脉冲');
  noRawNumber(r, '神经'); assert.ok(r.learned.some((x) => x.feat.includes('••••••0671')), '特征里的号码打码');
  // 通路结构文件还没有：照样出，只是没名字没图
  const dir2 = tmp();
  write(path.join(dir2, 'nerves-fish.json'), nervesSnap);
  write(path.join(dir2, 'nerves-sister.json'), { ...nervesSnap, who: 'sister' });
  const o2 = createOrgans({ brains, stateDirOf: () => dir2, now: () => nowMs, memoryPort: 1 });
  const r2 = o2.nerves.read('fish');
  assert.equal(r2.ok, true); assert.equal(r2.hasTopology, false); assert.deepEqual(r2.graph.nodes, []); assert.equal(r2.pulses[0].toName, r2.pulses[0].to, '没有结构文件时用 id 当名字');
  const r3 = createOrgans({ brains, stateDirOf: () => dir2, now: () => nowMs, memoryPort: 1 }).nerves.read('sister');
  assert.equal(r3.ok, true, '姐姐那份：来源名 sister 换成「小鲸鱼」'); assert.ok(r3.pulses.some((p) => p.src === '小鲸鱼'));
  fs.rmSync(dir2, { recursive: true, force: true });
  ok('神经：7 种调质、学来的线前 10 按粗细、脉冲倒序前 20、活动度前 8、通路图坐标；没有结构文件也不报错');
}

// ④ 关系
{
  const r = organs.bonds.read('fish');
  assert.equal(r.ok, true);
  assert.equal(r.people.length, 8, '亲近度：最亲的前 8 个'); assert.ok(r.people.every((x, i, a) => i === 0 || a[i - 1].closeness >= x.closeness));
  assert.equal(r.people[0].name, '一位没留名字的', '没名字的人不露底，写「一位没留名字的」');
  assert.ok(r.people.every((p) => !('id' in p)), '人的 id 是指纹，不往外给');

  for (const fp of ['fp0abcdefgh', 'zzzzzzzzzz', 'gid0000001']) assert.ok(!JSON.stringify(r).includes(fp), `指纹 ${fp} 不出现在返回里`);

  assert.deepEqual(Object.keys(r.people[1]).sort(), ['closeness', 'count', 'familiarity', 'felt', 'hurt', 'kind', 'lastAt', 'name', 'trust'], '每个人：亲近 / 信任 / 疙瘩 / 体感句等');
  assert.equal(r.groups.length, 2); assert.equal(r.groups[0].label, '热闹开心'); assert.deepEqual([r.groups[0].joy, r.groups[0].hostility, r.groups[0].liveliness, r.groups[0].calm], [0.4, 0.02, 0.7, 0.2]); assert.deepEqual(r.groups[0].push, { valence: 0.12, arousal: 0.2 });
  assert.equal(r.wander.today, 3); assert.equal(r.wander.lastThought.line, '想到「那次下雨」，又想到「周末」（意思挺像）'); assert.equal(r.wander.walks.length, 2);
  assert.deepEqual(r.wander.walks[0].steps.map((s) => s.label), ['那次下雨', '一首歌', '周末']); assert.equal(r.wander.walks[0].steps[0].private, true, '从私聊来的那一段标出来');
  assert.deepEqual(r.skills.map((s) => s.label), ['读谱', '写书']); assert.equal(r.skills[0].level, 0.7); assert.equal(r.skills[0].felt, '这个我熟');
  assert.equal(r.felt.practice, '读谱这个我熟。');
  noRawNumber(r, '关系');
  const names = [...r.people.map((p) => p.name), ...r.groups.map((g) => g.name)];
  assert.ok(names.some((n) => n.includes('••••••0671')), '名字里的号码打码'); assert.ok(r.felt.bonds.includes('••••••0671'));
  assert.equal(maskDeep({ 'k10178': ['a10178b', 7, null] })['k••••••0671'][0], 'a••••••0671b', 'maskDeep 连键名一起打码，不动数字');
  ok('关系：亲近度前 8 个只给名字不给 id、群气氛、走神（私聊标出来）、熟练度和体感句，号码打码');
}

// ⑤ 睡眠和梦：假记忆服务
const mem = { mode: 'ok', hits: [] };
const item = (i, extra = {}) => ({ id: `hexid${i}abcdef`, label: i === 0 ? `[瞬间] 和 QQ ${NUM} 聊天` : `记忆${i}`, kind: '瞬间', brief: `简述${i}`.padEnd(120, '长'), private: i === 1, strength: Math.round((0.95 - i * 0.05) * 100) / 100, stability: 12.34, recalls: i, replays: 1, ...extra });
const dream = (id, extra = {}) => ({
  version: 1, brain: 'whale', sleepId: id, at: Date.parse(`${id}T15:30:00Z`), atText: `${id.slice(5).replace('-', '/')} 23:30`, phase: 'rem', seed: 'hexid0abcdef',
  fragments: [
    { id: 'hexid0abcdef', th: 'th0', label: '那次下雨', kind: '瞬间', source: '瞬间/x.jsonl', today: true, when: '今天', private: false, emotion: 'joy', emotionLabel: '开心', emotionStrength: 0.8, brief: '下雨天回家', elements: ['老大', '雨'] },
    { id: 'hexid1abcdef', th: 'th1', label: '私下说的话', kind: '聊天记录', source: '聊天记录/老大.md', today: false, when: '3 天前', private: true, emotion: 'joy', emotionLabel: '开心', emotionStrength: 0.6, brief: `我和${NUM}`, elements: ['老大'] }
  ],
  elements: [{ word: '老大', kind: '人', from: 'a' }, { word: '老大', kind: '人', from: 'b' }, { word: '雨', kind: '话题', from: 'a' }, { word: `群${NUM}`, kind: '地方', from: 'b' }],
  emotions: [{ id: 'joy', label: '开心', n: 2 }], tone: 0.5, toneText: '偏暖', links: [], shown: false, ...extra
});
const memServer = http.createServer((rq, rs) => {
  const u = new URL(rq.url, 'http://127.0.0.1');
  mem.hits.push(u.pathname + u.search);
  const send = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json' }); rs.end(JSON.stringify(obj)); };

  if (mem.mode === 'old') { send({ ok: false, error: 'not found' }, 404);

 return; }

  const brain = u.searchParams.get('brain');

  if (u.pathname === '/strength') {
    send({
      ok: true, brain, total: 2200, avg: 0.41, updatedAt: T0, pendingRecalls: 2,
      bins: [0, 0.2, 0.4, 0.6, 0.8].map((f, i) => ({ from: f, to: Math.min(1, Math.round((f + 0.2) * 10) / 10), n: (i + 1) * 100 })),
      byKind: { 聊天记录: { n: 2000, avg: 0.4 }, 瞬间: { n: 100, avg: 0.6 } }, reinforced: 15, demoted: 1,
      // 2026-11-05（七之九）：标记按服务的真值；想起算数的次数；按快慢层
      wiredIntoRecall: true, usage: { used: 3, self: 1, offered: 40, replay: 20 }, byLayer: { 当下: { n: 2000, avg: 0.4, halfLife: 14 }, 身份: { n: 5, avg: 1, halfLife: null } },
      strongest: Array.from({ length: 7 }, (_, i) => item(i)), weakest: Array.from({ length: 6 }, (_, i) => item(i, { strength: 0.05 + i * 0.01 })), mostReinforced: Array.from({ length: 5 }, (_, i) => item(i))
    });
  } else if (u.pathname === '/dreams') send({ ok: true, brain, dreams: ['2026-10-29', '2026-10-28', '2026-10-27'].map((id) => dream(id)) });
  else send({ ok: false, error: 'not found' }, 404);
});
await new Promise((resolve) => memServer.listen(0, '127.0.0.1', resolve));
const memPort = memServer.address().port;

const report = (sleepId, at, extra = {}) => ({
  version: 1, brain: 'whale', name: '小鲸鱼', sleepId, at, atText: `2026-10-${sleepId.slice(-2)} 03:00`, dryRun: true, applied: false,
  window: { since: 1, until: at, sinceText: '10/28 03:00', untilText: '10/29 03:00' },
  counts: { candidates: 300, reinforced: 15, mergeGroups: 5, fade: 7, demoted: 1, dreamFragments: 2 },
  strengthBefore: { avg: 0.4, bins: [], reinforced: 10 }, strengthAfter: { avg: 0.41, bins: [], reinforced: 25 },
  phases: [
    { phase: 'deep', candidates: 300, reinforced: Array.from({ length: 8 }, (_, i) => ({ ...item(i), before: 0.5, after: 0.7, emotion: '开心' })),
      merge: Array.from({ length: 5 }, (_, g) => ({ keep: 'k', maxCos: 0.98 - g * 0.01, minCos: 0.9, size: 3, note: '几乎一模一样，可以只留一条', members: Array.from({ length: 4 }, (_, m) => ({ ...item(m), keep: m === 0 })) })),
      fade: { total: 7, threshold: 0.2, byKind: { 聊天记录: 7 }, note: '强度低只是不再优先想起', items: Array.from({ length: 7 }, (_, i) => ({ ...item(i), strength: 0.1, ageDays: 40 })), demoted: Array.from({ length: 4 }, (_, i) => item(i)) } },
    { phase: 'rem', note: '', fragments: [{ id: 'a', label: '那次下雨', emotion: '开心', today: true }] }
  ],
  ...extra
});
// 两份报告：旧的（at 小）文件改得晚，新的（at 大）文件改得早——要按报告里的时间挑，不按文件时间
write(path.join(idx('whale'), '睡眠整理', '2026-10-28.json'), report('2026-10-28', Date.parse('2026-10-28T19:00:00Z')));
write(path.join(idx('whale'), '睡眠整理', '2026-10-29.json'), report('2026-10-29', Date.parse('2026-10-29T19:00:00Z')));
fs.utimesSync(path.join(idx('whale'), '睡眠整理', '2026-10-29.json'), new Date(T0 - 3600e3), new Date(T0 - 3600e3));
write(path.join(stateDir, 'dreams-shown.json'), ['2026-10-27']);
write(path.join(sisterState, 'sister-state.json'), { dreamsShown: ['2026-10-29', '2026-10-28'], sleep: null });

{
  const o = createOrgans({ brains, stateDirOf, now: () => nowMs, memoryPort: memPort, sleepCacheMs: 0 });
  const r = await o.sleep.read('fish');
  assert.equal(r.ok, true);
  const s = r.strength;
  assert.equal(s.ok, true); assert.equal(s.from, 'service'); assert.equal(s.total, 2200); assert.equal(s.avg, 0.41); assert.equal(s.bins.length, 5); assert.deepEqual(s.bins[0], { from: 0, to: 0.2, n: 100 });
  assert.equal(s.strongest.length, 5, '最强取 5 条（服务给了 7 条）'); assert.equal(s.weakest.length, 5); assert.equal(s.mostReinforced.length, 5);
  assert.ok(s.strongest[0].brief.length <= 90, '简述裁短'); assert.equal(s.strongest[1].private, true); assert.deepEqual(s.byKind[0], { kind: '聊天记录', n: 2000, avg: 0.4 });
  assert.ok(mem.hits.some((h) => /^\/strength\?brain=whale/.test(h)) && mem.hits.some((h) => /^\/dreams\?brain=whale&n=3/.test(h)), '妹妹问的是 brain=whale');
  assert.equal(s.wiredIntoRecall, true, '「接没接进想起排序」照服务的真值'); assert.deepEqual(s.usage, { used: 3, self: 1, offered: 40, replay: 20 });
  assert.deepEqual(s.byLayer, [{ layer: '当下', n: 2000, avg: 0.4, halfLife: 14 }, { layer: '身份', n: 5, avg: 1, halfLife: null }]);
  const rp = r.report;
  assert.equal(rp.ok, true); assert.equal(rp.sleepId, '2026-10-29', '按报告里的时间挑最新的，不按文件改动时间');
  assert.deepEqual(rp.counts, { candidates: 300, reinforced: 15, mergeGroups: 5, fade: 7, demoted: 1, dreamFragments: 2 });
  assert.equal(rp.merge.length, 3, '合并组显示前几组'); assert.equal(rp.merge[0].members.length, 3); assert.equal(rp.merge[0].members[0].keep, true);
  assert.equal(rp.fade.items.length, 5); assert.equal(rp.fade.total, 7); assert.equal(rp.fade.demoted.length, 3); assert.equal(rp.reinforced.length, 5); assert.equal(rp.strength.after, 0.41);
  assert.deepEqual(rp.reviewed, [], '老报告没有温习这一项：空的，counts 里也不多出 reviewed');
  const d = r.dreams;
  assert.equal(d.ok, true); assert.equal(d.from, 'service'); assert.equal(d.list.length, 3);
  assert.deepEqual(d.list.map((x) => [x.sleepId, x.shown]), [['2026-10-29', false], ['2026-10-28', false], ['2026-10-27', true]], '妹妹：看 state/dreams-shown.json');
  assert.equal(d.list[0].toneText, '偏暖'); assert.deepEqual(d.list[0].emotions, [{ label: '开心', n: 2 }]);
  assert.deepEqual(d.list[0].elements.map((e) => e.word).slice(0, 2), ['老大', '雨'], '元素去重');
  assert.equal(d.list[0].fragments.length, 2); assert.equal(d.list[0].fragments[1].private, true, '从私聊来的那一段标「私聊」'); assert.equal(d.list[0].fragments[0].private, false); assert.equal(d.list[0].fragments[0].emotion, '开心');
  noRawNumber(r, '睡眠和梦'); assert.ok(!JSON.stringify(r).includes('hexid'), '记忆块的 id 不往外给');
  const rs = await o.sleep.read('sister');
  assert.ok(mem.hits.some((h) => /^\/strength\?brain=sister/.test(h)), '姐姐问的是 brain=sister');
  assert.deepEqual(rs.dreams.list.map((x) => [x.sleepId, x.shown]), [['2026-10-29', true], ['2026-10-28', true], ['2026-10-27', false]], '姐姐：看 sister-state.json 的 dreamsShown');
  assert.equal(rs.report.ok, false); assert.equal(rs.report.missing, true, '姐姐脑子里还没有整理报告');
  ok('睡眠和梦：强度最强 / 最弱 / 加固最多各 5 条和分布、最新整理报告按报告时间挑、梦的元素情绪基调和来源、私聊标出来、已告诉 / 还没，妹妹姐姐分开');

  // 缓存：45 秒内不重复问记忆服务；过了再问
  const o2 = createOrgans({ brains, stateDirOf, now: () => nowMs, memoryPort: memPort, sleepCacheMs: 45e3 });
  mem.hits.length = 0;
  await Promise.all([o2.sleep.read('fish'), o2.sleep.read('fish')]);
  const first = mem.hits.length;
  assert.equal(first, 2, '同时来两个请求只问一遍（/strength 一次 + /dreams 一次）');
  await o2.sleep.read('fish');
  assert.equal(mem.hits.length, first, '45 秒内不再问');
  nowMs += 60e3;
  await o2.sleep.read('fish');
  assert.equal(mem.hits.length, first * 2, '过了 45 秒再问');
  ok('睡眠块缓存：同时来的请求合并，45 秒内不重复去算强度');
}

{
  // 记忆服务还是旧版本（没有这两个接口）：强度退回上次存下的概况，梦直接读文件
  mem.mode = 'old';
  write(path.join(idx('whale'), '记忆强度.json'), { version: 1, updatedAt: T0, items: {}, summary: { total: 2200, avg: 0.39, bins: [{ from: 0, to: 0.2, n: 5 }, { from: 0.2, to: 0.4, n: 7 }], byKind: { 瞬间: { n: 100, avg: 0.6 } }, reinforced: 15, demoted: 1 } });
  write(path.join(idx('whale'), '梦', '2026-10-29.json'), dream('2026-10-29'));
  write(path.join(idx('whale'), '梦', '2026-10-28.json'), dream('2026-10-28'));
  const o = createOrgans({ brains, stateDirOf, now: () => nowMs, memoryPort: memPort, sleepCacheMs: 0 });
  const r = await o.sleep.read('fish');
  assert.equal(r.ok, true);
  assert.equal(r.strength.ok, true); assert.equal(r.strength.from, 'file'); assert.equal(r.strength.total, 2200); assert.deepEqual(r.strength.strongest, []); assert.match(r.strength.note, /旧版本/);
  assert.equal(r.dreams.from, 'file'); assert.deepEqual(r.dreams.list.map((x) => x.sleepId), ['2026-10-29', '2026-10-28']);
  assert.equal(r.report.ok, true, '整理报告是读文件的，服务旧了也有');
  // 服务没开（端口连不上）+ 什么文件都没有的姐姐：每一段各自说明，整体不报错
  const o3 = createOrgans({ brains, stateDirOf, now: () => nowMs, memoryPort: 1, sleepCacheMs: 0 });
  const rs = await o3.sleep.read('sister');
  assert.equal(rs.ok, true);
  assert.equal(rs.strength.ok, false); assert.match(rs.strength.reason, /^暂时读不到：记忆服务没有回应/);
  assert.equal(rs.report.ok, false); assert.equal(rs.dreams.ok, false); assert.equal(rs.dreams.missing, true);
  assert.equal((await o3.sleep.read('nobody')).ok, false);
  mem.mode = 'ok';
  ok('睡眠和梦的退路：服务旧版本 → 强度读上次的概况、梦读文件；服务没开 / 没有文件 → 各段说明原因，不报错');
}

// ⑥ 真的影子模块存下的快照也读得通（临时目录，假时钟，不碰活的东西）
{
  const real = tmp();
  const rootDir = path.join(real, 'root');
  const st = path.join(real, 'st');
  fs.mkdirSync(st, { recursive: true });
  let clock = T0;
  const levels = { stress: 0.4, sleepy: 0.2, focus: 0.5, alert: 0.4, security: 0.6, satisfaction: 0.5, grievance: 0.1 };
  const body = createBodyShadow({ who: 'fish', stateDir: st, sources: [], clock: () => clock, getLevels: () => levels, isAsleep: () => false });
  const nerve = createNerveShadow({ who: 'fish', stateDir: st, clock: () => clock, getLevels: () => levels, isAsleep: () => false });

  for (let i = 0; i < 4; i += 1) {
    clock += 60e3;
    body.record({ type: 'msg' });
    nerve.record({ type: 'msg_from_owner', text: '抱抱你' });
    assert.ok(body.tick(clock)); assert.ok(nerve.tick(clock));
  }

  const rb = brainsFor(rootDir);
  const mind = createMindShadow({ who: 'fish', root: rootDir, brains: rb, stateDir: st, fetchGraph: async () => null, clock: () => clock, skewMs: () => 0 });
  await mind.tick();
  const o = createOrgans({ brains: rb, stateDirOf: () => st, now: () => clock, memoryPort: 1 });
  const v = o.vitals.read('fish');
  assert.equal(v.ok, true, JSON.stringify(v)); assert.ok(v.heart.bpm > 30 && v.heart.bpm < 200); assert.ok(v.wave.label); assert.equal(v.recent.bpm.length, 4); assert.equal(typeof v.felt.wave, 'string');
  const n = o.nerves.read('fish');
  assert.equal(n.ok, true, JSON.stringify(n)); assert.equal(n.mods.length, 7); assert.ok(n.graph.nodes.length >= 40, '真的结构文件里有全部节点和坐标'); assert.ok(n.top.length === 8); assert.ok(n.top.every((x) => x.name));
  const b = o.bonds.read('fish');
  assert.equal(b.ok, true, JSON.stringify(b)); assert.ok(Array.isArray(b.people) && Array.isArray(b.groups) && Array.isArray(b.skills));
  noRawNumber([v, n, b], '真快照');
  fs.rmSync(real, { recursive: true, force: true });
  ok('真的 body / nerves / mind 影子模块存下的快照，控制台读得通（格式对得上）');
}

function brainsFor(root) { return createBrains(root); }

// ⑦ 路由：令牌、who 校验、没登记的器官
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const closeServer = (server) => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
function get(base, pathname, { token = TOKEN, headerToken = false } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(pathname, base);

    if (token && !headerToken) u.searchParams.set('token', token);

    http.get(u, { headers: token && headerToken ? { 'x-console-token': token } : {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;

        try { json = JSON.parse(buf.toString('utf8')); } catch { /* 不是 JSON */ }

        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    }).on('error', reject);
  });
}

fs.mkdirSync(path.join(work, 'public'), { recursive: true });
fs.writeFileSync(path.join(work, 'public', 'daughters.html'), '<!doctype html><title>她们俩</title>');
const data = createDaughtersData({ brains, stateDir, sisterStateDir: sisterState, skewMs: () => 3 * 3600e3, feiyuMoodFile: path.join(work, 'no-mood.json'), memoryPort: memPort, douyinCdpPort: 1 });
const dc = createDaughtersConsole({
  data, live: { serve() {}, stats: () => ({}) }, publicDir: path.join(work, 'public'), memoryPort: memPort,
  isAuthed: (rq, url) => String(url.searchParams.get('token') ?? rq.headers['x-console-token'] ?? '') === TOKEN,
  fish: { hormonesEnabled: () => false, online: () => ({}), context: () => [], now: () => ({}) },
  sister: { port: 1, token: () => TOKEN, stateDir: sisterState, configFile: path.join(work, 'none.json') }
});
const server = http.createServer(async (rq, rs) => {
  const url = new URL(rq.url, 'http://127.0.0.1');
  const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };

  if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody: async () => ({}), headers: {} }))) sendJson({ ok: false, error: 'nope' }, 404);
});
const base = `http://127.0.0.1:${await listen(server)}`;

try {
  for (const k of ['vitals', 'nerves', 'bonds', 'sleep']) {
    const p = `/api/daughters/${k}?who=fish`;
    assert.equal((await get(base, p, { token: '' })).status, 403, `没带令牌：${k}`);
    assert.equal((await get(base, p, { token: 'wrong-token-wrong-token' })).status, 403, `令牌不对：${k}`);
    const okRes = await get(base, p, { headerToken: true });
    assert.equal(okRes.status, 200, `头里带令牌：${k}`); assert.equal(okRes.json.ok, true, k);
    assert.equal((await get(base, p)).status, 200, `?token= 也行：${k}`);
    assert.equal((await get(base, `/api/daughters/${k}?who=nobody`)).status, 400, `who 校验：${k}`);
    assert.equal((await get(base, `/api/daughters/${k}`)).status, 400, `没给 who：${k}`);
    const sis = await get(base, `/api/daughters/${k}?who=sister`);
    assert.equal(sis.status, 200, `缺数据也是 200 不是报错：${k}`);
  }

  const miss = (await get(base, '/api/daughters/vitals?who=sister')).json;
  assert.deepEqual([miss.ok, miss.missing, miss.reason], [false, true, NO_DATA], '接口缺文件也回统一的那句话');
  assert.equal((await get(base, '/api/daughters/sleep?who=fish')).json.dreams.list.length, 3, '睡眠和梦走的是假记忆服务（异步 read 被 await 了）');
  assert.equal((await get(base, '/api/daughters/__proto__?who=fish')).status, 404);
  assert.equal((await get(base, '/api/daughters/organ?who=fish')).status, 404, '没登记的 404');
  const meta = (await get(base, '/api/daughters/meta')).json;
  assert.deepEqual(meta.organs.map((o) => o.key), ['ear', 'vitals', 'core', 'nerves', 'bonds', 'causes', 'sleep', 'tongue', 'voice', 'clinic', 'afterglow', 'eyes', 'larynx', 'nose', 'hippocampus'], 'meta 里列出登记了的器官（2026-10-31 加了 lv2 原因记录 causes；11-05 舌头、耳朵听语音、身体核心 core、看病记录 clinic、余温 afterglow、眼睛 eyes、声带 larynx、鼻子 nose；11-06 海马体 hippocampus）');
  // 2026-11-06 海马体：假记忆服务没有 /hippocampus/status → 200 + 「服务没回应 / 旧版本」，不抛、不 500
  const hip = await get(base, '/api/daughters/hippocampus?who=fish');
  assert.equal(hip.status, 200, '海马体接口在');
  assert.equal(hip.json.ok, true);
  assert.equal(hip.json.service.up !== true || hip.json.from !== 'service', true, '假服务没有海马体接口，不能当成服务给的');
  assert.equal((await get(base, '/api/daughters/body?who=fish')).json.ok, true, '原来的「心情 + 激素」那一块没被抢走');
  assert.equal((await get(base, '/api/daughters/ear?who=fish')).json.ok, true, '耳朵还在');
  ok('路由：四个新接口都要令牌（头或 ?token=），who 校验，缺数据是 200 + 说明，异步的睡眠块被 await，旧的 body / ear 不受影响');
} finally { await closeServer(server); await closeServer(memServer); }

// ⑧ 页面和源码
{
  const html = fs.readFileSync(path.join(ROOT, 'public', 'daughters.html'), 'utf8');
  const views = html.slice(html.indexOf('4b. 器官块'), html.indexOf('5. 运行情况'));
  assert.match(html, /ORGAN_VIEWS\s*=\s*\{[\s\S]*?ear:[\s\S]*?vitals:[\s\S]*?nerves:[\s\S]*?bonds:[\s\S]*?sleep:/, '页面的器官登记表里有四个新的');

  for (const fn of ['renderVitals', 'renderNerves', 'renderBonds', 'renderSleep', 'nerveGraph']) assert.match(views, new RegExp(String.raw`function ${fn}\(`), `有 ${fn}`);

  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(views), '新器官的画法不拼 HTML，全用 textContent / createElement');
  assert.ok(!/<script[^>]+src=|https?:\/\/(?!www\.w3\.org|houchao\.example\.com\/)/.test(html), '页面不引外部库、不连外网'); // 候潮按钮（nav.js，2026-12-01）是点了才去的链接，不算连外网
  assert.match(html, /@media \(max-width:600px\)/, '手机宽度有单独的样式');
  assert.match(html, /name=viewport|name="viewport"/);

  for (const t of ['还没有数据', '已经告诉她了', '还没告诉她', '长期负荷', '学来的强连线', '最近的脉冲', '亲近度', '熟能生巧', '最近的梦']) assert.ok(html.includes(t), `页面上有「${t}」`);

  const src = fs.readFileSync(path.join(ROOT, 'src', 'daughters-organs.js'), 'utf8');
  assert.ok(!/writeFile|appendFile|rmSync|unlink|rename|mkdir|createWriteStream/.test(src.replaceAll(/^\s*\/\/.*$/gm, '')), '器官模块只读，不写任何文件');
  assert.ok(!/from\s+['"]\.\/(bridge|body-|mind-|nerves|brainwave|arousal|load|energy|sickness|bonds|contagion|wander|practice)/.test(src), '不 import 被读的器官模块，只读它们存下的快照');
  assert.ok(/maskNumbers/.test(src) && /maskDeep/.test(src), '号码打码');
  ok('页面和源码：器官登记表、不拼 HTML、不引外部库、手机宽度样式、模块只读且不依赖被读的器官');
}

// 2026-11-05 睡眠存好几晚：stages.nights = 最近 7 晚（从 sleep-stages-<谁>[.日期].jsonl 的 k:'night' 行算），新的在前，同一晚取最后一行
{
  const dir = fs.mkdtempSync(path.join(work, 'nights-'));
  fs.writeFileSync(path.join(dir, 'sleep-stages-fish.json'), JSON.stringify({ v: 1, who: 'fish', at: new Date(T0).toISOString(), enabled: true, now: { asleep: false, stage: 'W', label: '醒着' }, lastNight: null, stats: { nights: 9, bySrc: [] }, recent: [] }));
  const row = (n, mins, extra = {}) => JSON.stringify({ k: 'night', night: `2026-10-${String(n).padStart(2, '0')}@23:00`, onsetBj: `2026-10-${n} 23:00`, endBj: `2026-10-${n + 1} 06:00`, sleptMin: mins, cycles: 4, reason: 'self', totals: { W: 5, N1: 30, N2: 200, N3: 60, REM: 80 }, ...extra });
  for (let n = 10; n <= 19; n++) fs.writeFileSync(path.join(dir, `sleep-stages-fish.2026-10-${n + 1}.jsonl`), `${JSON.stringify({ k: 'stim', night: 'x' })}\n${row(n, 400 + n)}\n`);
  fs.appendFileSync(path.join(dir, 'sleep-stages-fish.jsonl'), `${row(19, 999)}\n坏行\n`);
  const o = createOrgans({ brains, stateDirOf: () => dir, now: () => nowMs, memoryPort: 1, sleepCacheMs: 0 });
  const r = await o.sleep.read('fish');
  const ns = r.stages.nights;
  assert.equal(ns.length, 7, '最多 7 晚');
  assert.equal(ns[0].id, '2026-10-19@23:00', '新的在前');
  assert.equal(ns[0].sleptMin, 999, '同一晚取最后一行');
  assert.equal(ns[6].id, '2026-10-13@23:00');
  assert.deepEqual(Object.keys(ns[0].totals).sort(), ['N1', 'N2', 'N3', 'REM', 'W']);
  assert.ok(ns[0].onsetBj && ns[0].endBj);
  const none = createOrgans({ brains, stateDirOf: () => { const d = fs.mkdtempSync(path.join(work, 'n0-')); fs.writeFileSync(path.join(d, 'sleep-stages-fish.json'), JSON.stringify({ v: 1, now: { asleep: false } })); return d; }, now: () => nowMs, memoryPort: 1, sleepCacheMs: 0 });
  assert.deepEqual((await none.sleep.read('fish')).stages.nights, [], '没有记录就是空列表');
  ok('睡眠：最近 7 晚每晚的入睡 / 醒来 / 时长 / 各阶段分钟数');
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${passed} 组全部通过`);
