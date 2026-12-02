// 2026-11-06 五感 → 感受 → 激素（src/senses-appraisal.js + src/senses-shadow.js）的测试。假数据、临时目录，不碰真的 共享/、脑子、state/。
//   ① 第 2 层：她自己的话 → 几类感受，正负一样完整（暖、好笑、触动、平静、带劲、好吃、好奇 / 厌恶、害怕、烦、难过、被冒犯），修饰和否定照心情插件；
//   ② 第 1 层：先天只认物理性质（突然、响、快、浓、冷热、压、新旧），**不认是什么东西**：花香和机油一样浓就一样、甜和苦一样重就一样；
//   ③ 同一个小猫视频，她说「可爱」和她说「嫌弃」：激素走向相反（催产素 / 多巴胺 ↔ 皮质醇 / 肾上腺素，负面不升催产素）；
//   ④ 训练：越熟越淡；喜好 -1～+1 两头对称、越靠边越慢；连着嫌 N 次再喜欢一次会往回走，一直喜欢会翻过来；练出来的想凑近 / 想躲；
//   ⑤ lv2：sense-* 通路，每一笔原因记录带她说了什么、各层、喜好、熟了；控制台看得到；不进老模型；
//   ⑥ 身体核心：sense 那一行加到 imp 上，各激素真的往对的方向走；老状态照读；
//   ⑦ 影子端到端：不回放、看的马上算、尝 / 碰排队等她回应、喜好.jsonl 只加不改、经历流写「感受」（正的、负的都写）并同一天合并、报告；关得掉；
//   ⑧ 接线。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FEEL_PHYSIO, FEELS, SENSES_PARAMS, appraiseWords, applyLiking, causeNote, experienceSummary, familiarStep, habitStep, innateMusic, innateSmell,
  innateTaste, innateTouch, innateVoice, likingSignal, nextPref, prefMult, prefOf, respond,
} from '../src/senses-appraisal.js';
import {
  createSensesShadow, feelFromMoodSwing, renderSensesReport, stimFromDouyin, stimFromExplore, stimFromTaste, stimFromTouch, summarizeDay, tailLines,
} from '../src/senses-shadow.js';
import { createLv2State, lv2Levels, stepLv2 } from '../src/hormones-lv2.js';
import { recordView } from '../src/hormone-causes.js';
import { createHormoneShadow } from '../src/hormone-shadow.js';
import { createState, step } from '../src/physio/core.js';
import { applyImpulses } from '../src/physio/shadow.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const T0 = Date.parse('2026-11-06T02:00:00Z'); // 北京 10:00
const MIN = 60e3;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'senses-'));
const jl = (f, rows) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, rows.map((r) => `${JSON.stringify(r)}\n`).join('')); };
const readJl = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const CAT = { sense: 'see', at: T0, keys: ['看·小猫'], innate: { curious: 0.15 } };

// ①
{
  assert.deepEqual(appraiseWords('好可爱啊，心都化了').feel, { warm: 1 });
  assert.equal(appraiseWords('笑死我了哈哈哈').feel.fun, 1);
  assert.equal(appraiseWords('看哭了，好感动').feel.moved, 1);
  assert.equal(appraiseWords('风景好美，看着很平静').feel.calm, 1, '「平静」走心情词、「好美」走感官专属');
  assert.equal(appraiseWords('副歌好燃').feel.hype, 1);
  // 负面跟正面一样完整
  assert.ok(appraiseWords('嫌弃，有点恶心').feel.yuck >= 0.75, '厌恶');
  assert.ok(appraiseWords('好吓人，想躲开').feel.scared >= 0.75, '害怕');
  assert.ok(appraiseWords('好烦，不想看了').feel.annoyed >= 0.75, '烦');
  assert.equal(appraiseWords('好烦').feel.sad, undefined, '「烦」归烦，不混进难过');
  assert.ok(appraiseWords('看得我很难过').feel.sad > 0.5, '难过');
  assert.ok(appraiseWords('这话太过分了，被冒犯到，有点生气').feel.offended >= 0.75, '被冒犯');
  assert.equal(appraiseWords('有点生气').feel.sad, undefined, '「生气」归被冒犯');
  assert.ok(appraiseWords('有点吓人').feel.scared < 0.5, '「有点」是弱的');
  assert.deepEqual(appraiseWords('不好吃').feel, { yuck: 0.4 }, '「不好吃」算一点厌恶');
  assert.deepEqual(appraiseWords('甜', { sense: 'taste' }).feel, {}, '尝的时候「甜」是在说味道，不是心里甜');
  assert.ok(appraiseWords('心里甜甜的').feel.warm > 0, '别的时候「甜」还是心里甜');
  assert.deepEqual(appraiseWords('一点都不可爱也不吓人').feel, {}, '否定的不算');
  assert.deepEqual(appraiseWords('不烦，也不嫌弃').feel, {});
  assert.deepEqual(appraiseWords('今天去了图书馆，借了两本书').feel, {}, '没说感受就是空的');
  for (const k of ['yuck', 'scared', 'annoyed', 'sad', 'offended']) assert.ok(FEELS[k].valence < 0 && !FEEL_PHYSIO[k].bond, `${k}：负面，不升催产素`);
  ok('第 2 层：正负一样完整——暖 / 好笑 / 触动 / 平静 / 带劲 ↔ 厌恶 / 害怕 / 烦 / 难过 / 被冒犯；修饰、否定照心情插件；没说就是空的');
}

// ②
{
  const same = (a, b, m) => assert.deepEqual(a, b, m);
  // 闻：一样浓就一样，不看是什么味
  same(innateSmell({ onset: ['花'], smells: [{ odor: '花', felt: 6 }] }).innate, innateSmell({ onset: ['机油'], smells: [{ odor: '机油', felt: 6 }] }).innate, '花香和机油一样浓：先天一样');
  assert.ok(innateSmell({ onset: ['x'], smells: [{ odor: 'x', felt: 9 }] }).innate.startle > 0, '太冲一惊');
  assert.ok(!('approach' in innateSmell({ onset: ['花'], smells: [{ odor: '花', felt: 3 }] }).innate));
  // 尝：一样重就一样，不看甜苦
  same(innateTaste({ taste: { sweet: 8 } }), innateTaste({ taste: { bitter: 8 } }), '甜和苦一样重：先天一样');
  assert.ok(innateTaste({ taste: { spicy: 8 } }).startle > 0.1, '辣（化学上的热）一激灵');
  assert.ok(innateTaste({ taste: {}, tempC: 55 }).comfort > 0 && innateTaste({ taste: {}, tempC: 85 }).avoid > 0, '温热舒服、烫就身体上躲（只按温度）');
  // 碰：只看压和暖，不看是抱还是戳；睡着突然被碰一惊
  const hug = innateTouch({ kind: 'hug' });
  assert.ok(hug.comfort > 0 && !hug.startle);
  assert.deepEqual(innateTouch({ kind: 'poke' }), {}, '戳：压得不重、不暖，先天什么都没有（烦不烦由她说）');
  assert.ok(innateTouch({ kind: 'shake', asleep: true, felt: true }).startle > 0, '睡着被摇一惊');
  assert.ok(innateTouch({ kind: 'hug', asleep: true, felt: false }).comfort < hug.comfort / 3, '没感觉到的打折');
  // 听：快、响、意外（突然），重复 = 熟悉；不看好不好听
  const fast = innateMusic({ rhythm: { tempo: 160 }, dynamics: { loudRange: 0.7 }, repetition: { hookCandidate: true, coverage: 0.25 }, tension: { builds: [{ peak: 0.8 }] }, expectation: { peaks: [{ surprisal: 9 }] } });
  assert.ok(fast.innate.arouse > 0.25 && fast.innate.startle > 0 && fast.innate.familiar > 0.1 && !('chills' in fast.innate), '没有写死的「起鸡皮疙瘩 → 多巴胺」');
  const slow = innateMusic({ rhythm: { tempo: 70 }, dynamics: { loudRange: 0.1 } });
  assert.ok((slow.innate.arouse || 0) < 0.05);
  same(innateVoice({ facts: ['笑了两声'] }), innateVoice({ facts: ['哭了两声'] }), '笑声和哭声：先天一样（都没东西）');
  assert.ok(innateVoice({ facts: ['偏快'], features: { loud: { rangeDb: 20 } } }).arouse > 0);
  for (const x of [fast.innate, hug, innateTaste({ taste: { spicy: 10 }, tempC: 90 })]) for (const v of Object.values(x)) assert.ok(v <= 0.4, '先天那层都很小');
  // 没表态：只有先天
  const r = respond({ sense: 'taste', at: T0, keys: ['尝·红烧肉'], innate: innateTaste({ taste: { sweet: 5 }, tempC: 55 }) }, {});
  assert.deepEqual(r.feel, {});
  assert.ok(r.physio.bond === 0 && r.physio.reward === 0 && r.signal === null, '没表态：没有好恶、不动喜好');
  ok('第 1 层：只认物理性质——花香和机油、甜和苦、笑和哭、抱和戳，只要强度一样先天就一样；没表态时只有这一层');
}

// ③
{
  const love = respond({ ...CAT, said: '好可爱，心都化了' }, {});
  const hate = respond({ ...CAT, said: '嫌弃，看着就烦，不想看' }, {});
  const fear = respond({ ...CAT, said: '好吓人，想躲' }, {});
  assert.ok(love.physio.bond >= 0.25 && love.physio.reward > 0.05 && love.physio.distress === 0, '可爱：催产素 + 多巴胺');
  assert.ok(hate.physio.bond === 0 && hate.physio.distress > 0.15 && hate.physio.acute > 0, '嫌弃：皮质醇、肾上腺素，催产素不升');
  assert.ok(fear.physio.acute > 0.2 && fear.physio.distress > 0.15 && fear.physio.bond === 0, '害怕：肾上腺素 + 皮质醇');
  assert.ok(love.signal.signal > 0 && hate.signal.signal < 0, '给喜好的信号方向相反');
  assert.equal(love.innate.curious, hate.innate.curious, '先天那层两边一样（同一个视频）');
  const hugNo = respond({ sense: 'touch', at: T0, keys: ['碰·抱·谁'], innate: innateTouch({ kind: 'hug' }), said: '不想碰，烦' }, {});
  assert.ok(hugNo.physio.bond === 0 && hugNo.physio.distress > 0, '被抱了但她说烦：这一层只有烦');
  assert.deepEqual(Object.values(respond({ sense: 'touch', at: T0, keys: ['碰·抱·谁'], innate: innateTouch({ kind: 'hug' }) }, {}).physio).filter((v) => v > 0), [], '碰的先天层不重复进身体核心');
  ok('同一个小猫视频：「可爱」→ 催产素、多巴胺；「嫌弃」→ 皮质醇、肾上腺素、催产素不升；「害怕」→ 肾上腺素；先天那层两边一样');
}

// ④
{
  const hab = {};
  const a = habitStep(hab, ['看·小猫'], T0);
  const b = habitStep(hab, ['看·小猫'], T0 + MIN);
  assert.ok(a === 1 && b < a && habitStep(hab, ['看·小猫'], T0 + 10 * 3600e3) > 0.9, '连着来变淡，久了缓回来');
  const fam = {};
  let f;

  for (let i = 0; i < 20; i += 1) f = familiarStep(fam, ['闻·海风'], T0 + i * 3600e3);

  assert.ok(f.mult >= SENSES_PARAMS.familiar.floor && f.mult < 0.6 && f.familiar > 0.1);
  // 对称：一直喜欢 / 一直嫌，走到的地方正好相反
  let up = 0;
  let down = 0;

  for (let i = 0; i < 60; i += 1) { up = nextPref(up, 1); down = nextPref(down, -1); }

  assert.ok(up > 0.9 && up <= 1 && Math.abs(up + down) < 1e-9, `上下限对称：${up} / ${down}`);
  assert.equal(prefMult(1) * prefMult(-1), 1, '倍数也对称：×2 / ÷2');
  assert.ok(nextPref(0, 1) - 0 > nextPref(0.8, 1) - 0.8, '往外越靠边越慢');
  assert.ok(nextPref(-0.8, 1) - -0.8 > nextPref(0, 1), '往回走反而快一点');
  // 连着嫌 10 次，再喜欢一次：往回走；之后一直喜欢：翻过来
  const likes = {};
  const hate = { signal: -1 };

  for (let i = 0; i < 10; i += 1) applyLiking(likes, ['看·小猫'], hate);

  const after10 = likes['看·小猫'];
  applyLiking(likes, ['看·小猫'], { signal: 1 });
  const back1 = likes['看·小猫'];
  assert.ok(after10 < -0.5 && back1 > after10, `嫌了十次 ${after10}，喜欢一次回到 ${back1}`);
  let n = 1;

  while (likes['看·小猫'] < 0 && n < 100) { applyLiking(likes, ['看·小猫'], { signal: 1 }); n += 1; }

  assert.ok(likes['看·小猫'] > 0 && n < 20, `后来一直喜欢，${n} 次就翻过来了`);
  // 下一次的反应：嫌惯了的，同一句「可爱」反应小、没说话也有点想躲；喜欢惯了的反过来
  const disliked = { '看·小猫': -0.6 };
  const liked = { '看·小猫': 0.6 };
  const c0 = respond({ ...CAT, said: '可爱' }, {});
  const cNeg = respond({ ...CAT, said: '可爱' }, { likes: disliked });
  const cPos = respond({ ...CAT, said: '可爱' }, { likes: liked });
  assert.ok(cNeg.feel.warm < c0.feel.warm && cPos.feel.warm > c0.feel.warm, '正面感受 × 2^p');
  const yNeg = respond({ ...CAT, said: '嫌弃' }, { likes: disliked });
  const y0 = respond({ ...CAT, said: '嫌弃' }, {});
  assert.ok(yNeg.feel.yuck > y0.feel.yuck, '嫌惯了的：负面感受更重');
  const silentNeg = respond({ ...CAT }, { likes: disliked });
  const silentPos = respond({ ...CAT }, { likes: liked });
  assert.ok(silentNeg.learned.avoid > 0 && silentNeg.physio.distress > 0 && !silentNeg.learned.approach, '没说话也自己想躲（练出来的）');
  assert.ok(silentPos.learned.approach > 0 && silentPos.physio.reward > silentNeg.physio.reward && silentPos.physio.distress === 0);
  assert.equal(prefOf(disliked, ['看·小猫', '看·没见过']), -0.3);
  // 信号
  assert.ok(likingSignal({ feel: {}, liked: true }).signal > 0 && likingSignal({ feel: {}, action: 'skip' }).signal < 0);
  const bad = likingSignal({ feel: { warm: 0.5 }, context: { stress: 0.8 } });
  assert.ok(bad.signal < likingSignal({ feel: { warm: 0.5 } }).signal && bad.why.includes('当时正难受'), '跟不好的事连在一起：往下扣一点');
  ok('训练：越熟越淡；喜好 -1～+1 两头对称、越靠边越慢；嫌了 10 次再喜欢一次往回走、一直喜欢会翻过来；练出来的想凑近 / 想躲');
}

// ⑤
{
  let st = createLv2State({ now: T0, persona: 'fish' });
  const r = respond({ ...CAT, said: '好可爱，心都化了' }, { likes: { '看·小猫': 0.5 } });
  const note = causeNote('see', '小猫踩奶', r, '好可爱，心都化了');
  assert.ok(note.includes('看') && note.includes('小猫踩奶') && note.includes('可爱') && note.includes('喜好+0.5') && note.includes('练出来的想凑近'), note);
  const evOf = (rr, nt) => ({ type: 'sense', at: T0, sense: 'see', note: nt, items: rr.lv2.map((it) => ({ path: it.path, base: it.layer === 'feel' ? rr.raw.feel[it.k] : (it.layer === 'learned' ? it.amount : rr.raw.innate[it.k]), liking: it.layer === 'feel' ? rr.liking : 1, habit: rr.habit })) });
  const ev = evOf(r, note);
  assert.ok(!ev.items.some((x) => x.path === 'sense-0-curious'), '看的好奇已经有 novelty 通路，这里不再进 lv2');
  const before = lv2Levels(st);
  st = stepLv2(st, { now: T0 + 60 * MIN, events: [ev] }).state;
  const after = lv2Levels(st);
  assert.ok(after.satisfaction > before.satisfaction && after.security > before.security, '暖：满足、被在乎往上');
  const recs = st.records.filter((x) => x.path === 'sense-warm');
  assert.ok(recs.length >= 2 && recs.every((x) => x.note === note && x.sense === 'see' && x.f.liking === r.liking));
  const view = recordView(recs[0], T0 + 60 * MIN, st);
  assert.equal(view.text, note, '控制台「为什么升了」就是这一句');
  assert.ok(view.factors.some((x) => x.startsWith('她的喜好 ×1.41')));
  // 嫌弃：压力往上、满足往下，被在乎不涨；被冒犯：委屈
  const h = respond({ ...CAT, said: '嫌弃，看着就烦' }, {});
  const s2 = stepLv2(createLv2State({ now: T0, persona: 'fish' }), { now: T0 + 60 * MIN, events: [evOf(h, 'x')] }).state;
  const l2 = lv2Levels(s2);
  assert.ok(l2.stress > before.stress && l2.satisfaction < before.satisfaction && l2.security <= before.security, '嫌弃：压力升、满足降');
  const off = stepLv2(createLv2State({ now: T0, persona: 'fish' }), { now: T0 + 60 * MIN, events: [{ type: 'sense', at: T0, note: 'x', items: [{ path: 'sense-offended', base: 1 }] }] }).state;
  assert.ok(lv2Levels(off).grievance > before.grievance, '被冒犯：委屈');
  // 不进老模型
  const dir = tmp();
  const sh = createHormoneShadow({ who: 'fish', stateDir: dir, clock: () => T0 });
  const old0 = JSON.stringify(sh.snapshot().hormones.h);
  sh.recordLv2(ev);
  assert.equal(JSON.stringify(sh.snapshot().hormones.h), old0, '老模型一个数都不动');
  assert.ok(sh.lv2Snapshot().state.records.some((x) => x.path === 'sense-warm'));
  ok('lv2：sense-* 通路（正的、负的、练出来的），原因记录带她说了什么 / 各层 / 喜好 / 熟了，控制台看得到；只进 lv2，不进老模型');
}

// ⑥
{
  const base = createState('fish', T0);
  const run = (b) => { let s = b;

 for (let i = 0; i < 15; i += 1) s = step(s, { realMs: T0 + (i + 1) * MIN, asleep: false });

 return s; };
  const plain = run(base);
  const love = run(applyImpulses(base, [{ type: 'sense', imp: respond({ ...CAT, said: '好可爱，心都化了' }, {}).physio }]));
  const hate = run(applyImpulses(base, [{ type: 'sense', imp: respond({ ...CAT, said: '嫌弃，恶心，看着就烦' }, {}).physio }]));
  assert.ok(love.h.oxytocin > plain.h.oxytocin + 0.03 && love.h.cortisol <= plain.h.cortisol + 1e-9, `可爱：催产素升 ${plain.h.oxytocin} → ${love.h.oxytocin}`);
  assert.ok(hate.h.cortisol > plain.h.cortisol && hate.h.adrenaline > plain.h.adrenaline && Math.abs(hate.h.oxytocin - plain.h.oxytocin) < 1e-9, '嫌弃：皮质醇、肾上腺素升，催产素不动');
  const c = run(applyImpulses(base, [{ type: 'sense', imp: respond({ sense: 'hear', at: T0, keys: ['听·x'], said: '很平静', innate: { arouse: 0.3 } }, {}).physio }]));
  assert.ok(c.h.serotonin > plain.h.serotonin && c.h.noradrenaline > plain.h.noradrenaline, '平静 → 血清素，快和响 → 去甲');
  const old = structuredClone(base);
  delete old.imp.calm; delete old.imp.arouse; delete old.imp.distress;
  assert.ok(Number.isFinite(run(old).h.serotonin), '老状态没有新通道也能走');
  ok('身体核心：可爱 → 催产素升；嫌弃 → 皮质醇、肾上腺素升、催产素不动；平静 → 血清素；老状态照读');
}

// ⑦
{
  const root = tmp();
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  const brain = path.join(root, '家', '小鲸鱼', '脑子');
  const chatDir = path.join(root, '家', '小鲸鱼', '聊天记录');
  const share = path.join(root, '共享');
  const skew = 3 * 3600e3;
  let now = T0 + skew; // 本机钟快三小时
  const explore = path.join(stateDir, 'explore-impressions.jsonl');
  jl(explore, [{ at: now - 3600e3, title: '旧的', impression: '好可爱', topics: ['旧'] }]); // 历史：不回放
  const touchFile = path.join(share, '家', '触碰.jsonl');
  const tasteFile = path.join(share, '味道', '尝过-fish.jsonl');
  jl(touchFile, []); jl(tasteFile, []);
  const moodFile = path.join(root, 'mood.json');
  const errors = [];
  const make = (o = {}) => createSensesShadow({ who: 'fish', root, stateDir, skewMs: () => skew, clock: () => now, moodFile, douyinDir: null, onError: (e) => errors.push(e), getContext: () => ({ stress: 0.2 }), ...o });
  let s = make();
  assert.deepEqual(s.tick(), [], '第一次从末尾开始，不回放');
  // 看：马上算
  jl(explore, [{ at: now, title: '小猫踩奶合集', why: '标题就好软', impression: '好可爱，心都化了，想rua', topics: ['小猫', '踩奶'], liked: true, tell: '姐姐你看这个小猫' }]);
  now += MIN;
  let evs = s.tick();
  assert.equal(evs.length, 1);
  assert.ok(evs[0].items.some((x) => x.path === 'sense-warm' && x.base === 1) && evs[0].note.includes('小猫踩奶合集'));
  let log = readJl(path.join(stateDir, 'senses-fish.jsonl'));
  assert.equal(log.length, 1);
  assert.ok(log[0].physio.bond > 0.2 && log[0].keys.includes('看·小猫') && log[0].said.includes('心都化了') && log[0].bj.startsWith('2026-11-06 10:0'), '日志里时间按北京时间');
  const likeRows = readJl(path.join(brain, '感官', '喜好.jsonl'));
  assert.ok(likeRows.length === 2 && likeRows.every((l) => l.p > 0 && l.p0 === 0) && likeRows[0].why.includes('标了喜欢'), '喜好.jsonl：一行一次变化');
  let exp = readJl(path.join(brain, '经历', '经历.jsonl'));
  assert.equal(exp.length, 1);
  assert.ok(exp[0].item.type === '感受' && exp[0].item.by === 'senses' && exp[0].item.summary.includes('小猫踩奶') && exp[0].item.summary.includes('可爱'), exp[0].item.summary);
  assert.equal(exp[0].item.times[0], '2026-11-06 10:00');
  // 同一天又看了一条小猫：经历流合并成一条，喜好再涨
  jl(explore, [{ at: now, title: '小猫第二弹', impression: '又是小猫，好可爱', topics: ['小猫'], liked: true }]);
  now += 70 * MIN;
  s.tick();
  exp = readJl(path.join(brain, '经历', '经历.jsonl'));
  assert.equal(exp.at(-1).op, 'merge');
  assert.equal(exp.at(-1).item.times.length, 2);
  const pUp = s.likes()['看·小猫'];
  assert.ok(pUp > likeRows[0].p, '喜欢得更深了');
  // 负面也写：嫌弃一条狗视频 → 喜好往下、经历流里「觉得嫌弃」
  jl(explore, [{ at: now, title: '狗狗拆家', impression: '嫌弃，看着就烦，不想看', topics: ['狗狗'], liked: false }]);
  now += MIN;
  s.tick();
  const dog = readJl(path.join(stateDir, 'senses-fish.jsonl')).at(-1);
  assert.ok(dog.feel.yuck > 0 && dog.feel.annoyed > 0 && dog.physio.bond === 0 && dog.physio.distress > 0.2);
  assert.ok(s.likes()['看·狗狗'] < 0, '嫌了：喜好往负走');
  const dogExp = readJl(path.join(brain, '经历', '经历.jsonl')).at(-1).item;
  assert.ok(dogExp.summary.includes('狗狗拆家') && dogExp.summary.includes('嫌弃'), `负面的感官经历也写进经历流：${dogExp.summary}`);
  // 尝：排队，等她回应（厨房那句 + 聊天）
  const eatAt = now;
  jl(tasteFile, [{ at: eatAt, who: 'fish', kind: 'eat', what: '红烧肉', taste: { sweet: 5, salty: 5, umami: 6 }, tempC: 56 }]);
  jl(path.join(share, '家', '厨房日志.jsonl'), [{ at: eatAt - skew + 20e3, who: 'fish', kind: 'eat', text: '在厨房吃了红烧肉：好香，入口就化' }]);
  const bj = (ms) => new Date(ms - skew + 8 * 3600e3).toISOString().slice(11, 16);
  fs.mkdirSync(chatDir, { recursive: true });
  fs.writeFileSync(path.join(chatDir, '2026-11-06-老大.md'), `# 聊天\n- ${bj(eatAt + 2 * MIN)} **小鲸鱼**：红烧肉甜甜的好下饭\n- ${bj(eatAt + 3 * MIN)} **老爹**：好吃就多吃点\n- ${bj(eatAt + 4 * MIN)} **小鲸鱼**：今天天气不错\n`);
  now += MIN;
  assert.deepEqual(s.tick(), [], '尝了先排着');
  now = eatAt + 11 * MIN;
  evs = s.tick();
  assert.equal(evs.length, 1);
  const eat = readJl(path.join(stateDir, 'senses-fish.jsonl')).at(-1);
  assert.ok(eat.sense === 'taste' && eat.said.includes('好香') && eat.said.includes('下饭') && !eat.said.includes('天气'), `她吃时写的那句 + 聊吃的话：${eat.said}`);
  assert.ok(eat.feel.tasty > 0.5 && eat.innate.comfort > 0 && eat.keys.includes('尝·红烧肉'));
  // 碰：被老大摸头，她回抱 + 心情甜了一下
  const touchAt = now;
  jl(touchFile, [{ id: 't1', at: touchAt, from: 'owner', to: 'fish', kind: 'pat_head', asleep: false, felt: true }, { id: 't2', at: touchAt + 2 * MIN, from: 'fish', to: 'owner', kind: 'hug' }]);
  fs.writeFileSync(moodFile, JSON.stringify({ timeline: [{ at: touchAt + MIN, delta: 3, dimsDelta: { sweet: 6 } }] }));
  now += MIN;
  s.tick();
  now = touchAt + 11 * MIN;
  s.tick();
  const pat = readJl(path.join(stateDir, 'senses-fish.jsonl')).at(-1);
  assert.ok(pat.sense === 'touch' && pat.back === true && pat.feel.warm > 0.4 && pat.keys[0] === '碰·摸头·老大', JSON.stringify(pat));
  assert.ok(pat.physio.bond > 0.1, '她的回应（回抱、心情甜）进身体核心');
  assert.deepEqual(feelFromMoodSwing([{ at: 5, dimsDelta: { happy: 12, sad: 0 } }, { at: 6, dimsDelta: { calm: 1 } }], 0, 10), { fun: 0.6 }, '一点一点漂的不算');
  // 重启接着读，不重复
  const n0 = readJl(path.join(stateDir, 'senses-fish.jsonl')).length;
  s = make();
  now += MIN;
  s.tick();
  assert.equal(readJl(path.join(stateDir, 'senses-fish.jsonl')).length, n0, '重启不重放');
  assert.equal(s.likes()['看·狗狗'] < 0 && s.likes()['看·小猫'], pUp, '重启后喜好从 喜好.jsonl 读回来');
  // 报告
  const rows = readJl(path.join(stateDir, 'senses-fish.jsonl'));
  const md = renderSensesReport('2026-11-06', { fish: summarizeDay(rows, readJl(path.join(brain, '感官', '喜好.jsonl'))), sister: summarizeDay([], []) });
  assert.ok(md.includes('| 看 | 3 |') && md.includes('| 尝 | 1 |') && md.includes('| 碰 | 1 |') && md.includes('看·小猫 0→+') && md.includes('看·狗狗 0→-') && md.includes('今天没有记到'), md);
  assert.ok(!md.includes(root) && !/\d{6,}/.test(md), '报告里没有本地路径、没有长数字');
  assert.ok(!fs.existsSync(path.join(root, 'workspace')), '临时目录里默认不写报告');
  const off = make({ enabled: false });
  jl(explore, [{ at: now, title: 'x', impression: '好可爱', topics: ['x'] }]);
  assert.deepEqual(off.tick(), []);
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ senses: { enabled: false } }));
  assert.equal(make({ enabled: undefined }).enabled, false, 'config 的 senses.enabled=false 关掉');
  assert.equal(errors.length, 0, errors.map((e) => e.message).join('；'));
  // 纯函数小件
  assert.ok(stimFromDouyin({ at: 1, title: '小猫 #萌宠', author: '某人', reflection: '笑死', action: 'share', topics: ['萌宠'] }).keys.includes('看·某人'));
  assert.equal(stimFromExplore({ at: 1, kind: 'music', title: 'x', impression: '好听' }).sense, 'hear');
  assert.deepEqual(stimFromTaste({ at: 1, what: '柠檬茶', taste: { sour: 6, sweet: 4 } }).keys, ['尝·柠檬茶', '尝·酸', '尝·甜']);
  assert.equal(stimFromTouch({ at: 1, from: 'fish', to: 'sister', kind: 'hug' }, 'fish'), null, '她碰别人不算她被碰');
  assert.ok(experienceSummary('see', '小猫', { feel: { warm: 1 }, words: ['可爱'] }).startsWith('看了「小猫」，觉得可爱'));
  assert.deepEqual(tailLines(path.join(root, 'nope.jsonl'), undefined).rows, []);
  ok('影子端到端：不回放、看的马上算、尝 / 碰排队等她回应、喜好只加不改（正负都记、重启读回）、经历流写「感受」（可爱的、嫌弃的都写）并同一天合并、报告、关得掉');
}

// ⑧ 接线
{
  const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const feed = src('src/hormone-feed.js');
  assert.ok(feed.includes('createSensesShadow(') && feed.includes('shadow.recordLv2?.(ev)'), 'hormone-feed 每分钟取一次、只交给 lv2');
  assert.ok(src('src/physio/shadow.js').includes('senses-${who}.jsonl'), '身体核心读 senses 日志');
  assert.ok(!src('src/bridge.js').includes('senses-shadow') && !src('sister/sister.mjs').includes('senses-shadow'), '桥接和 sister.mjs 不用改');
  const appraisal = src('src/senses-appraisal.js');
  assert.ok(!/smellApproach|smellAvoid|laugh|chills/.test(appraisal.replaceAll(/\/\/.*$/gm, '')), '先天层里没有按内容分的好恶表');
  ok('接线：hormone-feed 里起五感影子，身体核心读它的日志；bridge.js / sister.mjs 没动；先天层里没有按内容分的好恶表');
}

console.log(`\n五感 → 感受 → 激素：${passed} 组全部通过`);
