// 想念按人拆开（2026-12-16 老大）：三个人每人「想老大」+ 家里另外两位各一格。
// 全是纯函数 + 临时目录 + 假时钟：不碰活的 QQ、DSH、Edge、配置、进程，也不读写真的 state/（真状态只拷进临时目录读）。
// 覆盖：
//   ① 回放：大姐、二姐同一串事件喂改前备份（src/*.bak-longing-split-1216）和改后代码，逐拍比「想老大」「想原来那位姐妹」和其余老项，
//      lv2 水平、发生率、本来会做的（拿掉新加的找三妹）都要一模一样；从真状态（拷贝）起步也一样（顺带验老格式迁移不动原来那格）；
//   ② 事件带上 sib=原来那位，跟不带一样；
//   ③ 允许的那处差别：三妹来的消息以前当「群里冲她来的话」、发给三妹以前不记，现在进「想三妹」——量一下差多少（只打印，不断言大小）；
//   ④ 白珑两格各自涨落：大姐来消息只动想大姐、二姐来只动想二姐，没联系两格都涨；发给谁只动那一位；
//   ⑤ 找人的冲动分两人算，叫醒那句说清找谁（hormone-wake urgeLine、白珑 intake 的 createUrgeWatch）；
//   ⑥ 老格式迁移：白珑一格拆成两格都从原值起步；大姐二姐的三妹那格从原来那格离基线的一半起步；lv2 状态同样；
//   ⑦ 接线：incomingHormoneEvents / sentHormoneEvent / toolSendHormoneEvents 带 sib；白珑 body-tick 认得大姐、二姐；标签按人。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as H from '../src/hormones.js';
import { LV2, createLv2State, lv2Levels, stepLv2, upgradeLv2State, varsOf } from '../src/hormones-lv2.js';
import { createHormoneShadow } from '../src/hormone-shadow.js';
import { incomingHormoneEvents, sentHormoneEvent, toolSendHormoneEvents } from '../src/hormone-feed.js';
import { urgeLine, wakeUrges } from '../src/hormone-wake.js';
import { explainState } from '../src/hormone-causes.js';
import { bodyWords } from '../src/self-view.js';
import { pullFromLevels } from '../src/mood.js';
import { stimulusFeatures } from '../src/nerves.js';
import { hormoneLabelsOf } from '../src/daughters-data.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN = 60e3;
const HOUR = 60 * MIN;
let passed = 0;
const ok = (name) => { passed += 1; console.log('ok', name); };

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'longing-split-'));
const T0 = Date.parse('2026-12-10T01:00:00Z'); // 北京 9:00
const SIB0 = { fish: 'sister', sister: 'fish' }; // 大姐、二姐原来那一格是谁
const EXTRA = ['sanmeiPing', 'fishPing'];
const OLD_LV = ['sleepy', 'longingOwner', 'longingSister', 'curiosity', 'curiositySlow', 'curiosityImpulse', 'stress', 'satisfaction', 'alert', 'buzz', 'boredom',
  'createUrge', 'pride', 'grievance', 'security', 'securityBase', 'guard', 'focus', 'driveOwner', 'driveSister'];
const OLD_L2 = ['sleepPressure', 'longingOwner', 'longingSister', 'curiositySlow', 'curiosityImpulse', 'stress', 'satisfaction', 'alert', 'boredom', 'createUrge',
  'pride', 'grievance', 'security', 'curiosity', 'sleepy'];

// 改前的四个模块（备份）放进临时目录，互相 import 照旧
const oldDir = tmp();

for (const f of ['hormones.js', 'hormones-lv2.js', 'hormone-causes.js', 'hormone-shadow.js']) {
  const bak = path.join(ROOT, 'src', `${f}.bak-longing-split-1216`);
  assert.ok(fs.existsSync(bak), `少了改前备份 ${bak}`);
  fs.copyFileSync(bak, path.join(oldDir, f));
}

const OLD = await import(pathToFileURL(path.join(oldDir, 'hormone-shadow.js')).href);

// 激素二代的对齐数：照真配置（只读 hormones.lv2Live）
const lv2LiveOf = (who) => {
  const f = who === 'fish' ? path.join(ROOT, 'config.json') : path.join(ROOT, 'sister', 'config.json');

  try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))?.hormones?.lv2Live || { enabled: true, offsets: {} }; } catch { return { enabled: true, offsets: {} }; }
};

function rng(seed) {
  let s = seed >>> 0;

  return () => {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;

    return s / 2 ** 32;
  };
}

const TEXTS = ['嗯', '真棒，做得好', '陪陪我嘛', '你好烦', '抱抱', '哈哈哈笑死', '晚安', '在干嘛'];
// 每分钟抽一次：落在哪一档就来哪种事件（累计概率上限，没落进任何一档就这一分钟没事）
const PICKS = [
  [0.02, (t) => ({ type: 'msg_from_owner', text: t })],
  [0.03, () => ({ type: 'sent_to_owner' })],
  [0.04, (t, r, sib) => ({ type: 'msg_from_sister', text: t, ...sib })],
  [0.047, (t, r, sib) => ({ type: 'sent_to_sister', ...sib })],
  [0.08, (t, r) => ({ type: 'group_msg', text: t, toMe: r() < 0.2, novelty: r() })],
  [0.085, () => ({ type: 'mentioned' })],
  [0.09, (t, r) => ({ type: 'novelty', text: '猫猫弹钢琴', strength: r() })],
  [0.092, () => ({ type: 'tool_fail' })],
  [0.094, (t, r) => ({ type: 'praised', strength: 0.6, from: r() < 0.5 ? 'owner' : 'sister' })],
  [0.096, () => ({ type: 'cold', strength: 0.5, from: 'owner' })],
  [0.097, () => ({ type: 'created', kind: 'diary' })],
  [0.098, () => ({ type: 'peeked' })],
  [0.1, (t, r) => ({ type: 'mood', negative: r() * 0.5, positive: r() * 0.5 })],
];

/** 三妹（私聊）来一句、她回一句。'old'：改前认不出是家里人，当陌生私聊；'new'：改后进三妹那格 */
function sanmeiEvents(mode, i, t) {
  if (mode === 'old') return [[i, { type: 'group_msg', toMe: true, text: t }]];

  return [[i, { type: 'msg_from_sister', sib: 'sanmei', text: t }], [i + 2, { type: 'sent_to_sister', sib: 'sanmei' }]];
}

/** 第 i 分钟的事件：[[分钟, 事件], ...]（随机数的取用顺序固定，两遍回放一样） */
function minuteEvents(i, r, sib, sanmei) {
  const hour = ((i / 60) + 9) % 24;
  const out = [];

  if (Math.abs(hour - 1) < 1 / 60) out.push([i, { type: 'sleep' }]);
  if (Math.abs(hour - 8.5) < 1 / 60) out.push([i, { type: 'wake' }]);

  const x = r();
  const t = TEXTS[Math.floor(r() * TEXTS.length)];
  const pick = PICKS.find(([lim]) => x < lim);

  if (pick) out.push([i, pick[1](t, r, sib)]);
  if (i % 300 === 7) out.push([i, { type: 'weather', text: r() < 0.5 ? '小雨' : '晴' }]);
  if (sanmei && i % 97 === 13) out.push(...sanmeiEvents(sanmei, i, t));

  return out;
}

/** 一串混着来的事件（按分钟编号）。withSib：姐妹的事件带 sib=原来那位；sanmei：'old' | 'new' | ''（三妹的消息按改前 / 改后的认法加进来）。 */
function script(who, { minutes = 2 * 24 * 60, withSib = false, sanmei = '' } = {}) {
  const r = rng(who === 'fish' ? 11 : 23);
  const sib = withSib ? { sib: SIB0[who] } : {};
  const out = new Map();

  for (let i = 0; i < minutes; i += 1) {
    for (const [at, ev] of minuteEvents(i, r, sib, sanmei)) {
      if (!out.has(at)) out.set(at, []);

      out.get(at).push(ev);
    }
  }

  return out;
}

function seededDir(seedFiles) {
  const dir = tmp();

  for (const [name, src] of Object.entries(seedFiles || {})) fs.copyFileSync(src, path.join(dir, name));

  return dir;
}

/** 跑一遍影子：每分钟喂事件、tick，记每拍的老日志行和 lv2 水平。seedFiles：起步状态文件（真状态的拷贝）。 */
function replay(create, who, evs, { minutes, seedFiles = null } = {}) {
  const dir = seededDir(seedFiles);
  let clock = T0;
  const sh = create({ who, stateDir: dir, clock: () => clock, interests: ['猫', '钢琴'], lv2Live: lv2LiveOf(who), sisterName: who === 'fish' ? '姐姐' : '妹妹' });
  const rows = [];

  for (let i = 0; i < minutes; i += 1) {
    clock += 60e3;

    for (const ev of evs.get(i) ?? []) sh.record({ ...ev, at: clock });

    const line = sh.tick();
    rows.push({ line, l2: sh.lv2Snapshot()?.levels ?? {} });
  }

  fs.rmSync(dir, { recursive: true, force: true });

  return rows;
}

const stripLine = (ln) => {
  if (!ln) return ln;

  const x = structuredClone(ln);

  for (const k of ['p', 'why']) for (const b of EXTRA) delete x[k]?.[b];

  if (Array.isArray(x.would)) x.would = x.would.filter((b) => !EXTRA.includes(b));

  x.lv = Object.fromEntries(OLD_LV.filter((k) => k in (ln.lv || {})).map((k) => [k, ln.lv[k]]));
  delete x.felt; // 感受句单独比（新加的「想三妹」会挤进来，见下面）

  return x;
};

/** 感受句的差别只能是「想三妹」带来的：要么句子里说到三妹，要么「拉不下脸先开口」这句只因为心里惦记着三妹才够得上（门槛 felt.guard.minLonging） */
function feltBySanmei(la, lb) {
  const both = `${la.felt}${lb.felt}`;

  if (/三妹/.test(both)) return true;

  const minL = H.DEFAULTS.felt.guard.minLonging;

  return /拉不下脸/.test(both) && (lb.lv.longingSanmei ?? 0) >= minL && Math.max(la.lv.longingOwner, la.lv.longingSister) < minL;
}

function noteMax(maxDiff, key, x, y) {
  maxDiff[key] = Math.max(maxDiff[key] || 0, Math.abs((x ?? 0) - (y ?? 0)));
}

/** 两遍回放逐拍比：返回 { ticks, maxDiff: {项: 最大差}, feltDiff: 不一样的感受句数, feltDiffNotSanmei } */
function compare(a, b) {
  const maxDiff = {};
  let feltDiff = 0;
  let feltDiffNotSanmei = 0;

  for (const [i, row] of a.entries()) {
    const la = row.line;
    const lb = b[i].line;
    assert.equal(Boolean(la), Boolean(lb), `第 ${i} 拍：一边有行一边没有`);

    if (!la) continue;

    for (const k of OLD_LV) noteMax(maxDiff, k, la.lv?.[k], lb.lv?.[k]);
    for (const k of OLD_L2) noteMax(maxDiff, `lv2.${k}`, row.l2[k], b[i].l2[k]);

    if (la.felt === lb.felt) continue;

    feltDiff += 1;

    if (!feltBySanmei(la, lb)) feltDiffNotSanmei += 1;
  }

  return { ticks: a.length, maxDiff, feltDiff, feltDiffNotSanmei };
}

const fmtDiff = (maxDiff, keys) => keys.map((k) => `${k} ${maxDiff[k].toFixed(4)}`).join('，');

const MINUTES = 2 * 24 * 60;

// ① 回放：改前 vs 改后，同一串事件，从新状态起步
for (const who of ['fish', 'sister']) {
  const evs = script(who, { minutes: MINUTES });
  const before = replay(OLD.createHormoneShadow, who, evs, { minutes: MINUTES });
  const after = replay(createHormoneShadow, who, evs, { minutes: MINUTES });
  const c = compare(before, after);

  for (const [k, d] of Object.entries(c.maxDiff)) assert.equal(d, 0, `${who}：${k} 跟改前不一样（最大差 ${d}）`);
  for (let i = 0; i < MINUTES; i += 1) assert.deepEqual(stripLine(after[i].line), stripLine(before[i].line), `${who}：第 ${i} 拍的老日志行（拿掉找三妹）跟改前不一样`);

  assert.equal(c.feltDiffNotSanmei, 0, `${who}：感受句除了多出「想三妹」以外跟改前一样`);
  console.log(`   ${who} 回放 ${c.ticks} 拍（${MINUTES / 60} 小时）：想老大、想原来那位、其余老项、lv2 水平、发生率、本来会做的逐拍完全一致；感受句因「想三妹」（说到三妹，或惦记三妹才够上「拉不下脸」）不同的 ${c.feltDiff} 拍`);
}

ok('回放：大姐、二姐同一串事件，改后「想老大」「想原来那位姐妹」等全部老项跟改前逐拍一致（新状态起步）');

// ① 续：从真状态（拷进临时目录）起步——老格式在这里自动迁移，原来那格一个数不动
for (const who of ['fish', 'sister']) {
  const sd = who === 'fish' ? path.join(ROOT, 'state') : path.join(ROOT, 'sister', 'state');
  const files = { [`hormones-${who}.json`]: path.join(sd, `hormones-${who}.json`), [`hormones-lv2-${who}.json`]: path.join(sd, `hormones-lv2-${who}.json`) };

  if (!Object.values(files).every((f) => fs.existsSync(f))) { console.log(`   ${who}：没有真状态文件，跳过这一项`); continue; }

  const M = 6 * 60;
  const evs = script(who, { minutes: M });
  const c = compare(replay(OLD.createHormoneShadow, who, evs, { minutes: M, seedFiles: files }), replay(createHormoneShadow, who, evs, { minutes: M, seedFiles: files }));

  for (const [k, d] of Object.entries(c.maxDiff)) assert.equal(d, 0, `${who}（真状态起步）：${k} 跟改前不一样（最大差 ${d}）`);

  console.log(`   ${who} 从真状态起步回放 ${M} 拍：老项、lv2 水平逐拍一致`);
}

ok('回放：从真状态（拷贝）起步也一致——迁移只加了三妹那格，原来两格没动');

// ② 事件带 sib=原来那位，跟不带一模一样
for (const who of ['fish', 'sister']) {
  const M = 12 * 60;
  const a = replay(createHormoneShadow, who, script(who, { minutes: M }), { minutes: M });
  const b = replay(createHormoneShadow, who, script(who, { minutes: M, withSib: true }), { minutes: M });

  for (let i = 0; i < M; i += 1) assert.deepEqual(b[i].line, a[i].line, `${who}：带 sib=${SIB0[who]} 跟不带不一样（第 ${i} 拍）`);
}

ok('sib 写明原来那位（二姐的 sister、大姐的 fish）跟不写一样');

// ③ 允许的那处差别：三妹的消息
for (const who of ['fish', 'sister']) {
  const before = replay(OLD.createHormoneShadow, who, script(who, { minutes: MINUTES, sanmei: 'old' }), { minutes: MINUTES });
  const after = replay(createHormoneShadow, who, script(who, { minutes: MINUTES, sanmei: 'new' }), { minutes: MINUTES });
  const c = compare(before, after);
  const lv2Keys = ['lv2.longingOwner', 'lv2.longingSister'];
  console.log(`   ${who} 三妹每 97 分钟来一句（她回一句），两天：改前当陌生私聊（group_msg toMe），改后进「想三妹」。最大差：${fmtDiff(c.maxDiff, ['longingOwner', 'longingSister', 'stress', 'satisfaction', 'security', 'grievance', 'boredom'])}；${fmtDiff(c.maxDiff, lv2Keys)}`);
  const lastS = after.at(-1).line.lv.longingSanmei;
  assert.ok(Number.isFinite(lastS), `${who}：日志里有想三妹`);
  assert.equal(c.maxDiff['lv2.longingSister'], 0, `${who}：三妹的消息不动 lv2 里的「想原来那位」`);
}

ok('三妹的消息只进「想三妹」：lv2 的想原来那位不动；别的项因为来源从「群里」变「家里人」有差（数字见上）');

// ④ 白珑两格各自涨落
{
  const mk = () => H.createState(undefined, { persona: 'sanmei', now: T0 });
  const base = H.step(mk(), { now: T0 + 6 * HOUR });
  assert.ok(base.h.longingSister > 0.06 && Math.abs(base.h.longingFish - base.h.longingSister) < 1e-12, '没联系：两格一起涨、一样多');
  const s1 = H.step(base, { now: T0 + 6 * HOUR + MIN, events: [{ type: 'msg_from_sister', sib: 'sister', text: '在干嘛', at: T0 + 6 * HOUR }] });
  const s0 = H.step(base, { now: T0 + 6 * HOUR + MIN });
  assert.ok(s1.h.longingSister < s0.h.longingSister - 0.05, '大姐来消息：想大姐落');
  assert.equal(s1.h.longingFish, s0.h.longingFish, '大姐来消息：想二姐不动');
  assert.equal(s1.peers.fish.lastContact, s0.peers.fish.lastContact, '大姐来消息：二姐那格的来往不动');
  const s2 = H.step(base, { now: T0 + 6 * HOUR + MIN, events: [{ type: 'msg_from_sister', sib: 'fish', text: '在干嘛', at: T0 + 6 * HOUR }] });
  assert.ok(s2.h.longingFish < s0.h.longingFish - 0.05 && s2.h.longingSister === s0.h.longingSister, '二姐来消息：只落想二姐');
  const s3 = H.step(base, { now: T0 + 6 * HOUR + MIN, events: [{ type: 'sent_to_sister', sib: 'fish', at: T0 + 6 * HOUR }] });
  assert.equal(s3.peers.fish.unanswered, 1, '发给二姐：二姐那格记一条没回');
  assert.equal(s3.peers.sister.unanswered, 0, '发给二姐：大姐那格不动');
  assert.ok(s3.h.longingFish >= s0.h.longingFish, '她自己发的不让想念落、也不让它涨');
  // lv2 同样
  let l = createLv2State({ now: T0, persona: 'sanmei' });
  l = stepLv2(l, { now: T0 + 6 * HOUR }).state;
  const L0 = lv2Levels(l);
  assert.ok(Math.abs(L0.longingSister - L0.longingFish) < 1e-12 && L0.longingSister > 0.06, 'lv2：没联系两格一起涨');
  const la = lv2Levels(stepLv2(l, { now: T0 + 6 * HOUR + 30 * MIN, events: [{ type: 'msg_from_sister', sib: 'sister', at: T0 + 6 * HOUR }] }).state);
  const lb = lv2Levels(stepLv2(l, { now: T0 + 6 * HOUR + 30 * MIN }).state);
  assert.ok(la.longingSister < lb.longingSister - 0.03 && Math.abs(la.longingFish - lb.longingFish) < 1e-12, 'lv2：大姐来消息只落想大姐');
  assert.deepEqual(varsOf('sanmei').filter((v) => v.startsWith('longing')), ['longingOwner', 'longingSister', 'longingFish'], '白珑的变量：想老大、想大姐、想二姐');
  assert.deepEqual(varsOf('fish').filter((v) => v.startsWith('longing')), ['longingOwner', 'longingSister', 'longingSanmei'], '二姐的变量：想老大、想大姐、想三妹');
}

ok('白珑：想大姐、想二姐各自涨落；大姐来消息只动想大姐，发给二姐只动二姐那格（老模型和 lv2 都是）');

// ⑤ 找人的冲动分两人算，叫醒说清是谁
{
  const st = H.createState(undefined, { persona: 'sanmei', now: T0 });
  st.h.longingFish = 0.97; st.h.longingSister = 0.1;
  const hz = H.hazards(st, { dtMin: 1 });
  assert.ok(hz.fishPing.p > 0.5 && hz.sisterPing.p < 0.05, `想二姐满了：找二姐的冲动高（${hz.fishPing.p.toFixed(3)}），找大姐低（${hz.sisterPing.p.toFixed(3)}）`);
  assert.deepEqual(H.roll(hz, () => 0.99, () => 0), ['fishPing'], '找二姐另用一路随机数抽');
  assert.deepEqual(H.roll(hz, () => 0.99), [], '老调用方（不给第二路随机数）只抽原来那十样');
  assert.deepEqual(Object.keys(H.hazards(H.createState(undefined, { persona: 'fish', now: T0 }), {})).slice(-1), ['sanmeiPing'], '二姐有找三妹');
  assert.equal(urgeLine(['sisterPing', 'fishPing'], { owner: '老爹', sister: '大姐', peers: { fishPing: '二姐' } }), '这会儿心里：想找大姐了；想找二姐了。');
  assert.equal(urgeLine(['sanmeiPing'], { sister: '姐姐', peers: { sanmeiPing: '三妹' } }), '这会儿心里：想找三妹了。');
  assert.deepEqual(wakeUrges({ would: ['sanmeiPing', 'fishPing', 'nap'] }), ['sanmeiPing', 'fishPing'], '找三妹 / 找二姐都叫醒');
  const { createUrgeWatch } = await import('../sanmei/intake.mjs');
  const woke = [];
  const w = createUrgeWatch({ cfg: { bodyWake: { enabled: false } }, stateDir: tmp(), wake: (why) => woke.push(why), ownerName: () => '老爹', now: () => T0, readLine: () => ({ at: 'x', would: ['fishPing'] }), readBody: () => null });
  w.tick();
  assert.deepEqual(woke, ['这会儿心里：想找二姐了。'], '白珑被叫醒时说想找二姐');
}

ok('找人的冲动分人算（找大姐 / 找二姐 / 找三妹），叫醒那句说清找谁；原来那十样的抽签不受影响');

// ⑥ 老格式迁移
{
  const now = T0;
  const oldSan = H.createState(undefined, { persona: 'default', now });
  oldSan.persona = 'sanmei'; delete oldSan.h.longingFish; oldSan.h.longingSister = 0.42; oldSan.peers = { owner: oldSan.peers.owner, sister: { ...oldSan.peers.sister, lastContact: now - HOUR, unanswered: 1 } };
  const up = H.upgradeState(structuredClone(oldSan));
  assert.equal(up.h.longingFish, 0.42, '白珑：二姐那格从原值整份起步');
  assert.equal(up.h.longingSister, 0.42, '白珑：大姐那格（原来那格）不动');
  assert.deepEqual(up.peers.fish, up.peers.sister, '白珑：二姐那格的来往记录整份抄');
  const oldFish = H.createState(undefined, { persona: 'fish', now });
  delete oldFish.h.longingSanmei; delete oldFish.peers.sanmei; oldFish.h.longingSister = 0.45;
  const upF = H.upgradeState(structuredClone(oldFish));
  assert.ok(Math.abs(upF.h.longingSanmei - 0.45 / 2) < 1e-12, '二姐：三妹那格 = 原来那格当前值的一半');
  assert.equal(upF.h.longingSister, 0.45, '二姐：原来那格不动');
  assert.ok(upF.peers.sanmei && upF.peers.sanmei.lastContact === 0, '二姐：三妹那格的来往从头记');
  assert.deepEqual(H.step(oldFish, { now: now + HOUR }).h.longingSister, H.step(H.upgradeState(structuredClone(oldFish)), { now: now + HOUR }).h.longingSister, 'step 读老格式自己迁移');
  // lv2 老格式：白珑原来只有一格
  let l = createLv2State({ now, persona: 'default' });
  l = stepLv2(l, { now: now + 5 * HOUR }).state; // 改前的样子：只有一格，先按老格式攒 5 小时
  l.persona = 'sanmei';
  const before = lv2Levels({ ...l, persona: 'default' }).longingSister;
  const up2 = upgradeLv2State(structuredClone(l));
  const L2 = lv2Levels(up2);
  assert.ok(Math.abs(L2.longingFish - before) < 1e-12 && Math.abs(L2.longingSister - before) < 1e-12, `lv2 白珑：两格都从原值起步（${before.toFixed(3)}）`);
  assert.ok(up2.records.some((r) => r.kind === 'split' && r.var === 'longingFish'), 'lv2：拆开记一条原因');
  assert.equal(upgradeLv2State(structuredClone(up2)).causes.length, up2.causes.length, '迁移只做一次');
  const ex = explainState(stepLv2(up2, { now: now + 6 * HOUR }).state, undefined, { peerNames: { sister: '大姐', fish: '二姐' } });
  assert.ok(ex.lines.some((x) => x.startsWith('想二姐偏高')) && ex.lines.some((x) => x.startsWith('想大姐偏高')), `原因里两格分开说：${ex.lines.join(' / ')}`);
  let lf = createLv2State({ now, persona: 'default' });
  lf = stepLv2(lf, { now: now + 8 * HOUR }).state;
  lf.persona = 'sister';
  const sBefore = lv2Levels({ ...lf, persona: 'default' }).longingSister;
  const upS = upgradeLv2State(structuredClone(lf));
  const LS = lv2Levels(upS);
  const lb = LV2.base.longingSister;
  assert.ok(Math.abs(LS.longingSister - sBefore) < 1e-12, 'lv2 大姐：原来那格不动');
  assert.ok(Math.abs(LS.longingSanmei - (lb + (sBefore - lb) / 2)) < 1e-9, `lv2 大姐：三妹那格从一半起步（${LS.longingSanmei.toFixed(3)}）`);
  // 影子从磁盘读老格式文件
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'hormones-sanmei.json'), JSON.stringify({ hormones: oldSan, shadow: {} }));
  fs.writeFileSync(path.join(dir, 'hormones-lv2-sanmei.json'), JSON.stringify({ state: l }));
  const sh = createHormoneShadow({ who: 'sanmei', stateDir: dir, clock: () => now + 5 * HOUR + MIN, lv2Live: { enabled: true, offsets: { longingSister: -0.3 } } });
  const line = sh.tick(now + 5 * HOUR + MIN);
  assert.ok(Number.isFinite(line.lv.longingFish) && Math.abs(line.lv.longingFish - line.lv.longingSister) < 1e-9, '影子读老文件：两格都在、起步一样（对齐数照原来那格）');
  assert.ok('fishPing' in line.p, '日志里有找二姐');
  fs.rmSync(dir, { recursive: true, force: true });
}

ok('老格式迁移：白珑一格拆两格都从原值起步；大姐二姐的想三妹从一半起步；lv2 同样；读到老文件自动迁移、只迁一次');

// ⑦ 接线和标签
{
  assert.deepEqual(incomingHormoneEvents({ where: 'private', isSister: true, sib: 'sanmei', text: '嗨' }), [{ type: 'msg_from_sister', text: '嗨', sib: 'sanmei' }]);
  assert.deepEqual(incomingHormoneEvents({ where: 'private', isSister: true, text: '嗨' }), [{ type: 'msg_from_sister', text: '嗨' }], '不给 sib 跟以前一样');
  assert.deepEqual(sentHormoneEvent('sister', '', 'fish'), { type: 'sent_to_sister', sib: 'fish' });
  assert.deepEqual(sentHormoneEvent('sister'), { type: 'sent_to_sister' });
  const SEND_TOOL = 'mcp__sister-qq__qq_send';
  const ctx = { ownerId: '1', fishId: '2', sanmeiId: '3', houseIds: ['9'] };
  assert.deepEqual(toolSendHormoneEvents(SEND_TOOL, { where: 'private:3' }, ctx), [{ type: 'sent_to_sister', sib: 'sanmei' }], '姐姐发给三妹');
  assert.deepEqual(toolSendHormoneEvents(SEND_TOOL, { where: '三妹' }, ctx), [{ type: 'sent_to_sister', sib: 'sanmei' }]);
  assert.deepEqual(toolSendHormoneEvents(SEND_TOOL, { where: '小鲸鱼' }, ctx), [{ type: 'sent_to_sister' }], '发给妹妹照旧');
  assert.deepEqual(toolSendHormoneEvents(SEND_TOOL, { where: 'group:9' }, ctx), [{ type: 'sent_to_sister' }, { type: 'sent_to_sister', sib: 'sanmei' }], '小房子里两位都听得到');
  assert.deepEqual(toolSendHormoneEvents(SEND_TOOL, { where: 'group:9' }, { ...ctx, sanmeiId: '' }), [{ type: 'sent_to_sister' }], '没配三妹号就跟以前一样');
  const { incomingEvents, sentEvents } = await import('../sanmei/body-tick.mjs');
  const roleOf = (u) => ({ 101: 'owner', 102: 'sister', 103: 'fish' })[u] || '';
  assert.equal(incomingEvents([{ uid: '103', text: '三妹' }], { roleOf })[0].sib, 'fish', '白珑：二姐来的认成二姐');
  assert.equal(incomingEvents([{ uid: '102', text: '在吗' }], { roleOf })[0].sib, 'sister', '白珑：大姐来的认成大姐');
  const seen = new Map([['private:103', 0]]);
  assert.deepEqual(sentEvents(seen, 'private:103', [{ uid: 'me', n: 1, text: '二姐好' }], { selfId: 'me', roleOf }), [{ type: 'sent_to_sister', sib: 'fish' }], '白珑发给二姐只动二姐那格');
  const sanL = hormoneLabelsOf('sanmei');
  assert.equal(sanL.levels.longingSister, '想大姐'); assert.equal(sanL.levels.longingFish, '想二姐'); assert.equal(sanL.behaviors.fishPing, '找二姐');
  assert.equal(hormoneLabelsOf('fish').levels.longingSister, '想姐姐'); assert.equal(hormoneLabelsOf('fish').levels.longingSanmei, '想三妹');
  assert.equal(hormoneLabelsOf('sister').levels.longingSister, '想妹妹'); assert.equal(hormoneLabelsOf('sister').behaviors.sanmeiPing, '找三妹');
  assert.match(bodyWords({ longingSanmei: 0.85 }, { sisterName: '姐姐' }), /挺想三妹的/);
  assert.match(bodyWords({ longingSister: 0.85, longingFish: 0.7 }, { sisterName: '大姐' }), /挺想大姐的.*有点想二姐|有点想二姐.*挺想大姐的/);
  assert.equal(pullFromLevels({ longingOwner: 0.1, longingSister: 0.2, longingSanmei: 0.95 }, undefined, { longingSanmei: '三妹' }).driver, '想三妹');
  assert.equal(pullFromLevels({ longingOwner: 0.95, longingSister: 0.2 }).driver, '想念', '想老大最多时照旧「想念」');
  assert.deepEqual(stimulusFeatures({ who: 'sanmei', from: 'sister', sib: 'fish' }), ['人:二姐']);
  assert.deepEqual(stimulusFeatures({ who: 'fish', from: 'sister' }), ['人:姐姐'], '不给 sib 跟以前一样');
  assert.deepEqual(stimulusFeatures({ who: 'sister', from: 'sister', sib: 'sanmei' }), ['人:三妹']);
  const s = H.createState(undefined, { persona: 'fish', now: T0 });
  s.h.longingSanmei = 0.9;
  assert.equal(H.feltLine(s, null, undefined, { sisterName: '姐姐' }).line, '有点想三妹了。', '感受句：新加那格叫三妹，不会叫成姐姐');
}

ok('接线、标签按人：消息 / 发送带 sib，白珑分得出大姐二姐；控制台、看看自己、心情、神经的「人」都按人叫');

fs.rmSync(oldDir, { recursive: true, force: true });
console.log(`想念按人拆开：${passed} 组全过`);
