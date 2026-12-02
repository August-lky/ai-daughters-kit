// 关系和心智（2026-10-30）：亲近 bonds / 传染 contagion / 走神 wander / 熟练 practice 四个器官 + 影子记录驱动 mind-shadow.js。
// 全是纯函数 + 临时目录 + 假时钟 + 假的图谱读取，不碰活的 QQ、DSH、配置、进程，也不读写真的 state/ 和她们的脑子。
// 里面出现的数字（号码）都是编出来的。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBrains } from '../src/brains.js';
import * as bonds from '../src/bonds.js';
import * as contagion from '../src/contagion.js';
import {
  DAY, HOUR, MIN, displayName, hasDigit, hashKey, makeRng, maskDigits, realMsOfBj, stripDigits, validateWiring,
} from '../src/mind-common.js';
import {
  MIND_LIMITS, convOfChatLog, createMindShadow, deepMask, graphFromMomentsDir, httpGraphFetcher, mindWiring, parseChatLine, startMindShadow,
} from '../src/mind-shadow.js';
import { MODULATORS, NODES as NERVE_NODES, SLOTS } from '../src/nerves.js';
import * as practice from '../src/practice.js';
import * as wander from '../src/wander.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-test-')); tmpDirs.push(d);

 return d; };

const T0 = Date.parse('2026-10-20T00:00:00Z');
const allFelt = []; // 所有体感句，最后统一查数字
const keep = (r) => { if (r?.line) allFelt.push(r.line);

 return r; };

const hasLongNumber = (s) => /[0-9０-９]{5,}/.test(String(s));
const sha = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');

function walkDir(dir) {
  const out = [];

  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, f.name);

    if (f.isDirectory()) out.push(...walkDir(full));
    else out.push(full);
  }

  return out.sort();
}

/** 目录里每个文件的指纹（看有没有被改、被新建、被删）。 */
const fingerprint = (dir) => Object.fromEntries(walkDir(dir).map((f) => [path.relative(dir, f), sha(f)]));

const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o);

 for (const v of Object.values(o)) deepFreeze(v); }

  return o;
};

/** 一个外人好的来往 n 次，每次隔 gapMs。 */
function befriend(state, key, name, n, { at = T0, gapMs = HOUR, good = 0.6, bad = 0 } = {}) {
  const events = [];

  for (let i = 0; i < n; i += 1) events.push({ type: 'interaction', key, name, at: at + i * gapMs, good, bad });

  return bonds.step(state, { now: at + n * gapMs, events });
}

// ═══════════════════════════ ① 亲近度 ═══════════════════════════

// ① 涨落：好的来往慢慢涨、坏的来往降得快、疙瘩过几天自己消
{
  for (const who of ['fish', 'sister']) {
    const base = bonds.bondCfg(who).other.baseClose;
    let s = bonds.createState({}, { now: T0, persona: who });
    s = befriend(s, '名:小明', '小明', 20);
    const up = bonds.closenessOf(s, '名:小明');
    assert.ok(up > base + 0.1, `${who} 好的来往 20 次后该比起点高不少：${up} vs ${base}`);
    assert.ok(bonds.trustOf(s, '名:小明') > bonds.bondCfg(who).other.baseTrust + 0.08, '信任也涨');
    assert.ok(s.people['名:小明'].fam > 0.5, '来往多了就熟');

    const t1 = s.t;
    const s2 = bonds.step(s, { now: t1 + 1000, events: [{ type: 'interaction', key: '名:小明', name: '小明', at: t1, good: 0, bad: 0.9 }] });
    const down = bonds.closenessOf(s2, '名:小明');
    assert.ok(up - down > 0.12, `${who} 被凶一下掉得快：${up} → ${down}`);
    assert.ok(s2.people['名:小明'].hurt > 0.1, '留下疙瘩');

    const s3 = bonds.step(s2, { now: t1 + 6 * DAY });
    assert.ok(s3.people['名:小明'].hurt < s2.people['名:小明'].hurt * 0.25, `${who} 疙瘩过几天消掉大半（姐姐对外人消得慢些）`);
    assert.ok(bonds.closenessOf(s3, '名:小明') > down + 0.05, '消了之后亲近回来一截');
  }

  // 掉得比涨得快：同样一次好、一次坏，坏的一下幅度更大
  let s = bonds.createState({}, { now: T0, persona: 'fish' });
  s = befriend(s, '名:乙', '乙', 6);
  const mid = bonds.closenessOf(s, '名:乙');
  const goodOne = bonds.step(s, { now: s.t + 1000, events: [{ type: 'interaction', key: '名:乙', name: '乙', at: s.t, good: 0.6, bad: 0 }] });
  const badOne = bonds.step(s, { now: s.t + 1000, events: [{ type: 'interaction', key: '名:乙', name: '乙', at: s.t, good: 0, bad: 0.6 }] });
  assert.ok(mid - bonds.closenessOf(badOne, '名:乙') > 3 * (bonds.closenessOf(goodOne, '名:乙') - mid), '一次坏的来往比一次好的分量重得多');
  ok('亲近度：好的来往慢慢涨，被凶降得快，疙瘩几天内自己消，信任和熟悉度跟着走（两人都是）');
}

// ② 回落到基线：很久不来往，亲近 / 信任回到起点，熟悉慢慢淡；家里人回到自己的高基线
{
  for (const who of ['fish', 'sister']) {
    const c = bonds.bondCfg(who);
    let s = bonds.createState({}, { now: T0, persona: who });
    s = befriend(s, '名:小明', '小明', 30);
    assert.ok(bonds.closenessOf(s, '名:小明') > c.other.baseClose + 0.1);
    const famBefore = s.people['名:小明'].fam;
    const quiet = bonds.step(s, { now: s.t + 3 * DAY });
    assert.ok(bonds.closenessOf(quiet, '名:小明') > bonds.closenessOf(s, '名:小明') - 0.03, '宽限期内基本不掉');
    const far = bonds.step(s, { now: s.t + 600 * DAY });
    assert.ok(Math.abs(bonds.closenessOf(far, '名:小明') - c.other.baseClose) < 0.01, `${who} 很久之后回到起点：${bonds.closenessOf(far, '名:小明')} vs ${c.other.baseClose}`);
    assert.ok(Math.abs(bonds.trustOf(far, '名:小明') - c.other.baseTrust) < 0.01);
    assert.ok(far.people['名:小明'].fam < famBefore * 0.1, '熟悉也淡了');
    assert.equal(bonds.strangerCloseness(far), c.other.baseClose, '没见过的人的起点');

    // 家里人：被冷淡一阵后回到自己的高基线，熟悉度不淡
    let f = bonds.createState({}, { now: T0, persona: who });
    f = bonds.step(f, { now: T0 + 1000, events: Array.from({ length: 10 }, (_, i) => ({ type: 'interaction', key: 'owner', at: T0 + i * 60e3 * 10, good: 0, bad: 0.9 })) });
    const hurt = bonds.closenessOf(f, 'owner');
    const healed = bonds.step(f, { now: f.t + 400 * DAY });
    assert.ok(Math.abs(bonds.closenessOf(healed, 'owner') - c.family.baseClose) < 0.02, `${who} 老大回到家里人的基线`);
    assert.ok(bonds.closenessOf(healed, 'owner') >= hurt);
    assert.ok(healed.people.owner.fam > 0.85, '家里人熟悉度不淡');
  }

  ok('亲近度：很久不来往回到起点（外人 / 家里人各回各的），熟悉度外人淡、家里人不淡');
}

// ③ 两人性格不同：姐姐对外人起点低涨得慢、对家里人有地板；妹妹起伏大
{
  const fish = bonds.bondCfg('fish');
  const sis = bonds.bondCfg('sister');
  assert.notDeepEqual(bonds.BOND_PERSONAS.fish, bonds.BOND_PERSONAS.sister);
  assert.ok(sis.other.baseClose < fish.other.baseClose && sis.other.up < fish.other.up, '姐姐对外人起点低、涨得慢');
  assert.ok(sis.family.floor > fish.family.floor && sis.family.baseClose > fish.family.baseClose, '姐姐对家里人起点高、有地板');
  assert.ok(sis.family.down < fish.family.down && sis.family.hurtGain < fish.family.hurtGain, '姐姐家里人不记仇');
  assert.equal(bonds.bondCfg('nobody').other.baseClose, fish.other.baseClose, '认不得的性格当妹妹');
  assert.equal(bonds.bondCfg('fish', { fish: { other: { baseClose: 0.9 } } }).other.baseClose, 0.9, '配置可以覆盖一项');

  const mk = (who) => {
    let s = bonds.createState({}, { now: T0, persona: who });
    s = befriend(s, '名:路人', '路人', 15);

    return s;
  };

  const f = mk('fish');
  const s = mk('sister');
  assert.ok(bonds.closenessOf(f, '名:路人') - fish.other.baseClose > 2 * (bonds.closenessOf(s, '名:路人') - sis.other.baseClose), '同样的来往，妹妹涨得比姐姐多得多');

  // 老大被凶一轮：妹妹掉得多，姐姐几乎不动；姐姐三十回都掉不到地板下面
  const scold = (st, n) => bonds.step(st, { now: T0 + n * 20 * MIN + 1000, events: Array.from({ length: n }, (_, i) => ({ type: 'interaction', key: 'owner', at: T0 + i * 20 * MIN, good: 0, bad: 0.9 })) });
  const f1 = bonds.createState({}, { now: T0, persona: 'fish' });
  const s1 = bonds.createState({}, { now: T0, persona: 'sister' });
  const fDrop = bonds.closenessOf(f1, 'owner') - bonds.closenessOf(scold(f1, 1), 'owner');
  const sDrop = bonds.closenessOf(s1, 'owner') - bonds.closenessOf(scold(s1, 1), 'owner');
  assert.ok(fDrop > 4 * sDrop, `妹妹被老大凶一下掉 ${fDrop}，姐姐只掉 ${sDrop}`);
  assert.ok(bonds.closenessOf(scold(s1, 30), 'owner') >= sis.family.floor - 1e-9, '姐姐的地板');
  assert.ok(bonds.closenessOf(scold(f1, 30), 'owner') >= fish.family.floor - 1e-9);
  assert.ok(bonds.closenessOf(scold(f1, 30), 'owner') < bonds.closenessOf(scold(s1, 30), 'owner'), '妹妹的地板更低');

  // 疙瘩来得猛去得也快（妹妹半天，姐姐对外人要两天半）
  assert.ok(fish.other.hurtHalfDays < sis.other.hurtHalfDays);
  ok('亲近度：两人性格分开——姐姐对外人淡、对家里人有地板不记仇，妹妹起伏大');
}

// ④ 一串话算一次来往、看见只涨熟悉、冷落只扣不算来往、人数有上限、不改传进来的状态
{
  const s = bonds.createState({}, { now: T0, persona: 'fish' });
  const frozen = deepFreeze(JSON.parse(JSON.stringify(s)));
  bonds.step(frozen, { now: T0 + 1000, events: [{ type: 'interaction', key: '名:甲', name: '甲', at: T0, good: 0.5, bad: 0 }] });
  assert.ok(Object.isFrozen(frozen), '传进来的状态没被改（冻住了也没抛）');

  const burst = bonds.step(s, { now: T0 + 5 * MIN, events: Array.from({ length: 5 }, (_, i) => ({ type: 'interaction', key: '名:甲', name: '甲', at: T0 + i * 10e3, good: 0.6, bad: 0 })) });
  assert.equal(burst.people['名:甲'].count, 1, '2 分钟内连着说的几句算一次来往');
  const spaced = bonds.step(s, { now: T0 + 6 * HOUR, events: Array.from({ length: 5 }, (_, i) => ({ type: 'interaction', key: '名:甲', name: '甲', at: T0 + i * HOUR, good: 0.6, bad: 0 })) });
  assert.equal(spaced.people['名:甲'].count, 5);
  assert.ok(bonds.closenessOf(spaced, '名:甲') > bonds.closenessOf(burst, '名:甲'), '隔开的来往比连着说的涨得多');

  const seen = bonds.step(s, { now: T0 + 3 * HOUR, events: [{ type: 'seen', key: '名:乙', name: '乙', at: T0 }, { type: 'seen', key: '名:乙', name: '乙', at: T0 + 5 * MIN }, { type: 'seen', key: '名:乙', name: '乙', at: T0 + 2 * HOUR }] });
  assert.equal(seen.people['名:乙'].count, 0, '看见不算来往');
  assert.ok(seen.people['名:乙'].fam > 0 && seen.people['名:乙'].fam < 0.05, '看见只涨一丁点熟悉');
  assert.equal(bonds.closenessOf(seen, '名:乙'), bonds.strangerCloseness(seen), '亲近没动');

  const cold = bonds.step(s, { now: T0 + HOUR, events: [{ type: 'cold', key: 'owner', at: T0 + 10 * MIN, strength: 0.4 }] });
  assert.equal(cold.people.owner.count, 0, '被冷落不算来往');
  assert.ok(cold.people.owner.hurt > 0.1 && bonds.closenessOf(cold, 'owner') < bonds.closenessOf(s, 'owner'), '被冷落扣一点');

  // 人数上限：外人超了丢最不熟的，家里人不丢
  let big = bonds.createState({ maxPeople: 20 }, { now: T0, persona: 'sister' });
  big = bonds.step(big, { now: T0 + DAY, events: Array.from({ length: 40 }, (_, i) => ({ type: 'seen', key: `名:路人${i}`, name: `路人${i}`, at: T0 + i * 1000 })) }, { maxPeople: 20 });
  assert.ok(Object.keys(big.people).length <= 20 && big.people.owner && big.people.sister, '人数有上限、家里人不丢');
  ok('亲近度：一串话算一次、看见只涨熟悉、冷落只扣不算来往、人数有上限、不改传进来的状态');
}

// ⑤ 好坏的判断 + 谁是谁
{
  const a = (t, o) => bonds.appraiseInteraction(t, o);
  assert.ok(a('你真棒，好厉害').good >= 0.8 && a('你真棒，好厉害').bad === 0);
  assert.ok(a('早点睡哦，注意身体').tags.includes('care'));
  assert.ok(a('哈哈哈好玩').tags.includes('play'));
  assert.ok(a('呵呵 就这？').bad >= 0.5 && a('呵呵 就这？').tags.includes('yinyang'), '阴阳怪气');
  assert.ok(a('傻逼 滚').bad >= 0.8 && a('傻逼 滚').tags.includes('insult'), '直接骂人');
  assert.ok(a('闭嘴 废物').bad >= 0.8, '凶');
  assert.ok(a('嗯').bad > 0 && a('嗯').good < 0.2, '敷衍算一点坏');
  assert.ok(a('今天吃了面条', { directed: true }).good >= 0.1, '冲她来的话至少有一点好');
  assert.ok(a('今天吃了面条', { directed: false }).good === 0);
  assert.ok(a('哈哈', { quick: true }).good > a('哈哈', { quick: false }).good - 1e-9, '回得快更好');
  assert.ok(a('你好棒但是傻逼').good < a('你好棒').good, '又夸又骂，好的打折');
  assert.deepEqual(a(''), { good: 0, bad: 0, tags: [] });

  const k = (n) => bonds.personKeyOf(n, { ownerNames: ['老大'], sisterNames: ['姐姐', '克劳德姐姐'] });
  assert.deepEqual(k('老大'), { key: 'owner', name: '老大' });
  assert.equal(k('克劳德姐姐').key, 'sister');
  assert.equal(k('小明').key, '名:小明');
  const num = k('90000000001');
  assert.ok(num.key.startsWith('号#') && !hasDigit(num.key) && !hasDigit(num.name), `号码当名字：换成指纹 ${num.key} / ${num.name}`);
  assert.equal(num.key, k('90000000001').key, '同一个号码得到同一个指纹');
  assert.notEqual(num.key, k('90000000002').key);
  assert.ok(!hasLongNumber(k('用户90000000001').key + k('用户90000000001').name), '夹着长数字的名字抹掉');
  ok('亲近度：好坏判断（夸 / 关心 / 玩 / 阴阳怪气 / 粗话 / 敷衍）、人键（老大 / 姐妹 / 名字 / 号码换指纹）');
}

// ⑥ 从聊天记录里认来往：冲她来的 / 只是看见 / 引用 / 小房子 / 冷落
{
  const conv = { key: 'g:测试群', type: 'group', house: false };
  const ctxs = new Map();
  const t = T0;
  const msgs = [
    { at: t, conv, speakerKey: '名:甲', speakerName: '甲', self: false, text: '今天天气不错' },
    { at: t + 1000, conv, speakerKey: '名:甲', speakerName: '甲', self: false, text: '小鲸鱼你好呀' },
    { at: t + 5000, conv, speakerKey: '', speakerName: '小鲸鱼', self: true, text: '来啦' },
    { at: t + 10_000, conv, speakerKey: '名:乙', speakerName: '乙', self: false, text: '哈哈是吗' },
    { at: t + 20_000, conv, speakerKey: '名:丙', speakerName: '丙', self: false, text: '啥' },
  ];
  const ev = bonds.bondEventsFromMessages(msgs, ctxs, { selfAliases: ['小鲸鱼', '鲸鱼'], selfName: '小鲸鱼' });
  assert.deepEqual(ev.map((e) => `${e.type}:${e.key}`), ['seen:名:甲', 'interaction:名:甲', 'interaction:名:乙', 'seen:名:丙'], '叫她名字 / 她说完马上接话 = 冲她来的；其余只是看见');
  assert.ok(ev.every((e) => !('text' in e)), '事件里不留原文');

  // 引用她的话也算冲她来；引用里的原话不算在这个人头上
  const q1 = bonds.bondEventsFromMessages([{ at: t, conv, speakerKey: '名:甲', speakerName: '甲', self: false, text: '[引用 小鲸鱼：傻逼] 谢谢你呀' }], new Map(), { selfAliases: ['小鲸鱼'], selfName: '小鲸鱼' });
  assert.equal(q1[0].type, 'interaction');
  assert.equal(q1[0].bad, 0, '引用里的粗话不算这个人说的');
  const q2 = bonds.bondEventsFromMessages([{ at: t, conv, speakerKey: '名:甲', speakerName: '甲', self: false, text: '[引用 小鲸鱼：你好] 傻逼' }], new Map(), { selfAliases: ['小鲸鱼'], selfName: '小鲸鱼' });
  assert.ok(q2[0].bad >= 0.8, '自己说的粗话算');

  // 小房子里家里人说的都算冲她来；私聊每句都算
  const house = bonds.bondEventsFromMessages([{ at: t, conv: { key: 'g:小房子', type: 'group', house: true }, speakerKey: 'owner', speakerName: '老大', self: false, text: '吃饭了没' }, { at: t + 1, conv: { key: 'g:小房子', type: 'group', house: true }, speakerKey: '名:路人', speakerName: '路人', self: false, text: '吃饭了没' }], new Map(), {});
  assert.deepEqual(house.map((e) => e.type), ['interaction', 'seen']);
  const priv = bonds.bondEventsFromMessages([{ at: t, conv: { key: 'p:owner', type: 'private', partnerKey: 'owner' }, speakerKey: 'owner', speakerName: '老大', self: false, text: '嗯' }], new Map(), {});
  assert.equal(priv[0].type, 'interaction');

  // 冷落：她连着说了两句，8 小时没人理，记一次（每段只记一次）；对方回了就不算
  const pc = new Map();
  const pconv = { key: 'p:owner', type: 'private', partnerKey: 'owner' };
  bonds.bondEventsFromMessages([
    { at: t, conv: pconv, speakerKey: '', speakerName: '小鲸鱼', self: true, text: '在吗' },
    { at: t + MIN, conv: pconv, speakerKey: '', speakerName: '小鲸鱼', self: true, text: '看到回我' },
  ], pc, {});
  assert.deepEqual(bonds.coldEvents(pc, t + 7 * HOUR), [], '不到 8 小时不算');
  const cold = bonds.coldEvents(pc, t + 9 * HOUR);
  assert.equal(cold.length, 1);
  assert.equal(cold[0].key, 'owner');
  assert.equal(cold[0].type, 'cold');
  assert.deepEqual(bonds.coldEvents(pc, t + 20 * HOUR), [], '每段只记一次');

  const pc2 = new Map();
  bonds.bondEventsFromMessages([
    { at: t, conv: pconv, speakerKey: '', speakerName: '小鲸鱼', self: true, text: '在吗' },
    { at: t + MIN, conv: pconv, speakerKey: '', speakerName: '小鲸鱼', self: true, text: '看到回我' },
    { at: t + 2 * MIN, conv: pconv, speakerKey: 'owner', speakerName: '老大', self: false, text: '来了' },
  ], pc2, {});
  assert.deepEqual(bonds.coldEvents(pc2, t + 20 * HOUR), [], '对方回了就没被冷落');
  ok('亲近度：从聊天记录认来往（叫名字 / 接话 / 引用 / 小房子 / 私聊）、引用里的原话不算、被冷落每段只记一次、事件不留原文');
}

// ⑦ 亲近度的体感句：带滞后、不出数字、名字里的数字去掉
{
  for (const who of ['fish', 'sister']) {
    let s = bonds.createState({}, { now: T0, persona: who });
    s = bonds.step(s, { now: T0 + 6 * MIN, events: [{ type: 'interaction', key: '名:小明99', name: '小明99', at: T0, good: 0, bad: 0.95 }, { type: 'interaction', key: '名:小明99', name: '小明99', at: T0 + 5 * MIN, good: 0, bad: 0.95 }] });
    const r = keep(bonds.feltLine(s, null, {}, { now: T0 + 10 * MIN }));
    assert.ok(r.line.includes('小明') && !hasDigit(r.line), `${who}：${r.line}`);
    assert.ok(r.shown.length <= 2);
    assert.ok(!r.line.includes('99'));
  }

  // 滞后：疙瘩在开关之间，没说过就不说，说着就接着说
  let s = bonds.createState({}, { now: T0, persona: 'fish' });
  s = bonds.step(s, { now: T0 + 10, events: [{ type: 'interaction', key: '名:小明', name: '小明', at: T0, good: 0, bad: 0.4 }] });
  s.people['名:小明'].hurt = 0.2;
  assert.equal(bonds.feltLine(s, null, {}, { now: s.t }).line, '', '0.2 还没到开口的门槛');
  const id = hashKey('名:小明').slice(0, 10);
  assert.ok(bonds.feltLine(s, { active: [`hurt:${id}`] }, {}, { now: s.t }).line.includes('小明'), '已经在说了，降到关门槛以下才不说');
  s.people['名:小明'].hurt = 0.1;
  assert.equal(bonds.feltLine(s, { active: [`hurt:${id}`] }, {}, { now: s.t }).line, '');

  // 全是数字的名字叫「一位群友」；好久没说话
  let g = bonds.createState({}, { now: T0, persona: 'fish' });
  g = bonds.step(g, { now: T0 + 1000, events: [{ type: 'interaction', key: 'owner', at: T0, good: 0.5, bad: 0 }] });
  const miss = keep(bonds.feltLine(g, null, {}, { now: T0 + 9 * DAY }));
  assert.ok(miss.line.includes('老大') && miss.line.includes('好久'), miss.line);
  const none = bonds.feltLine(g, null, {}, { now: T0 + 70 * DAY });
  assert.equal(none.line, '', '太久了就不说想了（已经是另一种状态）');

  // 好的来往刚发生：最近处得好
  let h = bonds.createState({}, { now: T0, persona: 'sister' });
  h = bonds.step(h, { now: T0 + 1000, events: Array.from({ length: 4 }, (_, i) => ({ type: 'interaction', key: '名:好友', name: '好友', at: T0 + i * 10 * MIN, good: 1, bad: 0 })) });
  assert.ok(keep(bonds.feltLine(h, null, {}, { now: T0 + 40 * MIN })).line.includes('好友'));
  ok('亲近度体感句：带滞后、名字里的数字去掉、好久没说话才说想、不出数字');
}

// ═══════════════════════════ ② 气氛判断 + 传染 ═══════════════════════════

const feats = (texts, at0, speakers, gap = 20e3) => texts.map((t, i) => ({ at: at0 + i * gap, sk: speakers[i % speakers.length], self: false, ...contagion.messageFeatures(t) }));

// ⑧ 气氛判断
{
  const now = T0 + HOUR;
  const f = contagion.messageFeatures;
  assert.ok(f('哈哈哈哈 笑死我了').joy > 0.4 && f('哈哈哈哈 笑死我了').host === 0);
  assert.ok(f('傻逼 你妈的').host >= 0.8 && f('傻逼 你妈的').joy === 0);
  assert.ok(f('😂😂😂').joy > 0.4, '表情也算');
  assert.ok(f('[引用 某人：傻逼] 哈哈').host === 0, '引用里的别人的原话不算');
  assert.ok(f('???!!!!').host > 0, '一串问号叹号算一点戾气');
  assert.deepEqual(f('今天吃面条'), { joy: 0, host: 0 });
  assert.ok(f('不好笑').joy < f('好笑哈哈哈').joy);

  const happy = contagion.atmosphereOf(feats(['哈哈哈', '笑死我了', '好耶', '233', '太好笑了'], now - 300e3, ['a', 'b', 'c']), now);
  assert.equal(happy.label, '热闹开心');
  assert.ok(happy.joy > 0.25 && happy.hostility === 0 && happy.speakers === 3 && happy.n === 5);

  const hostile = contagion.atmosphereOf(feats(['傻逼', '你妈的', '滚出去', '烦死了'], now - 300e3, ['a', 'b']), now);
  assert.equal(hostile.label, '有点冲');
  assert.ok(hostile.hostility > 0.5 && hostile.calm < 0.3);

  const fight = contagion.atmosphereOf(feats(Array.from({ length: 24 }, () => '傻逼 神经病'), now - 120e3, ['a', 'b', 'c', 'd', 'e', 'f'], 5e3), now);
  assert.equal(fight.label, '吵起来了');

  const lively = contagion.atmosphereOf(feats(Array.from({ length: 24 }, () => '好'), now - 120e3, ['a', 'b', 'c', 'd', 'e', 'f'], 5e3), now);
  assert.equal(lively.label, '热闹');

  assert.equal(contagion.atmosphereOf(feats(['嗯'], now - 900e3, ['a']), now).label, '冷清');
  assert.equal(contagion.atmosphereOf([], now).label, '没人说话');

  // 她自己说的不算；太久以前的不算；最多看最近 30 条
  const mine = feats(['哈哈', '哈哈', '哈哈'], now - 100e3, ['me']).map((x) => ({ ...x, self: true }));
  assert.equal(contagion.atmosphereOf(mine, now).n, 0);
  assert.equal(contagion.atmosphereOf(feats(['哈哈', '哈哈'], now - 40 * MIN, ['a']), now).n, 0, '20 分钟以外不看');
  assert.equal(contagion.atmosphereOf(feats(Array.from({ length: 50 }, () => '好'), now - 600e3, ['a', 'b'], 5e3), now).n, 30);
  ok('气氛判断：开心 / 有点冲 / 吵起来了 / 热闹 / 冷清 / 没人说话；表情、引用、她自己说的、时间窗口、条数上限');
}

// ⑨ 传染受亲近度影响
{
  const now = T0 + 5 * DAY;
  let fishB = bonds.createState({}, { now: T0, persona: 'fish' });
  fishB = befriend(fishB, '名:好友', '好友', 25);
  let sisB = bonds.createState({}, { now: T0, persona: 'sister' });
  sisB = befriend(sisB, '名:好友', '好友', 25);
  const joyRoom = (who) => feats(['哈哈哈', '笑死', '好耶', '233', '太好笑了', '哈哈'], now - 200e3, [who]);

  for (const [persona, b] of [['fish', fishB], ['sister', sisB]]) {
    const near = contagion.susceptibilityOf(joyRoom('名:好友'), now, b, persona);
    const far = contagion.susceptibilityOf(joyRoom('名:路人'), now, b, persona);
    assert.ok(near > far * 1.15, `${persona}：熟人的气氛带动得多：${near} vs ${far}`);
  }

  const owner = (persona) => {
    const b = bonds.createState({}, { now: T0, persona });

    return contagion.susceptibilityOf(joyRoom('owner'), now, b, persona);
  };

  const stranger = (persona) => contagion.susceptibilityOf(joyRoom('名:路人'), now, bonds.createState({}, { now: T0, persona }), persona);
  assert.ok(owner('sister') > 2.5 * stranger('sister'), '姐姐：老大在场带得动，外人在场基本不动');
  assert.ok(stranger('fish') > 2.5 * stranger('sister'), '妹妹被外人带着走，姐姐不太受外人影响');
  assert.equal(contagion.susceptibilityOf([], now, fishB, 'fish'), 0, '没人说话没被带动');

  // step：同样的开心屋子，熟人在场推得比外人在场多；闹的屋子往负的推；私聊不算
  const roomMsgs = (who) => ['哈哈哈', '笑死', '好耶', '233', '太好笑了', '哈哈', '好玩', '开心'].map((t, i) => ({ at: now - 240e3 + i * 20e3, conv: { key: 'g:甲群', type: 'group', name: '甲群' }, speakerKey: who, self: false, text: t }));
  const pushOf = (persona, b, who) => contagion.totalPush(contagion.step(contagion.createState({}, { now: T0, persona }), { now, messages: roomMsgs(who), bonds: b }));
  const nearPush = pushOf('fish', fishB, '名:好友');
  const farPush = pushOf('fish', fishB, '名:路人');
  assert.ok(nearPush.valence > 0.2 && nearPush.valence > farPush.valence * 1.15, `熟人在场推得多：${nearPush.valence} vs ${farPush.valence}`);
  assert.ok(nearPush.arousal > 0);
  assert.ok(pushOf('sister', sisB, '名:路人').valence < pushOf('fish', fishB, '名:路人').valence / 2, '同样一屋外人，姐姐被推得少得多');

  const angry = ['傻逼', '你妈的', '滚出去', '烦死了', '神经病', '恶心', '去死'].map((t, i) => ({ at: now - 200e3 + i * 20e3, conv: { key: 'g:乙群', type: 'group', name: '乙群' }, speakerKey: '名:好友', self: false, text: t }));
  const neg = contagion.step(contagion.createState({}, { now: T0, persona: 'fish' }), { now, messages: angry, bonds: fishB });
  assert.ok(contagion.totalPush(neg).valence < -0.2 && contagion.totalPush(neg).arousal > 0.1, '戾气往负的推');
  assert.equal(contagion.snapshot(neg, {}, { now }).strongest, '乙群');

  const dm = contagion.step(contagion.createState({}, { now: T0, persona: 'fish' }), { now, messages: roomMsgs('名:好友').map((m) => ({ ...m, conv: { key: 'p:好友', type: 'private' } })), bonds: fishB });
  assert.deepEqual(dm.groups, {}, '私聊不算屋子的气氛');

  // 气氛散了推动慢慢归零；妹妹跟得快散得也快，姐姐慢
  const base = contagion.step(contagion.createState({}, { now: T0, persona: 'fish' }), { now, messages: roomMsgs('名:好友'), bonds: fishB });
  const baseS = contagion.step(contagion.createState({}, { now: T0, persona: 'sister' }), { now, messages: roomMsgs('owner'), bonds: sisB });
  const peakF = contagion.totalPush(base).valence;
  const peakS = contagion.totalPush(baseS).valence;
  assert.ok(peakF > 0 && peakS > 0);
  const laterF = contagion.totalPush(contagion.step(base, { now: now + 25 * MIN, bonds: fishB })).valence;
  const laterS = contagion.totalPush(contagion.step(baseS, { now: now + 25 * MIN, bonds: sisB })).valence;
  assert.ok(laterF / peakF < laterS / peakS, `妹妹散得比姐姐快：${laterF / peakF} vs ${laterS / peakS}`);
  const gone = contagion.totalPush(contagion.step(base, { now: now + 6 * HOUR, bonds: fishB }));
  assert.ok(Math.abs(gone.valence) < 0.01 && gone.arousal < 0.01, '几个小时后归零');
  assert.ok(contagion.CONTAGION_PERSONAS.fish.gain > contagion.CONTAGION_PERSONAS.sister.gain && contagion.CONTAGION_PERSONAS.fish.tauMin < contagion.CONTAGION_PERSONAS.sister.tauMin, '性格参数分开');

  // 上限
  const many = Array.from({ length: 80 }, (_, i) => ({ at: now - 1000 * (80 - i), conv: { key: `g:群${i % 40}`, type: 'group', name: `群${i % 40}` }, speakerKey: '名:好友', self: false, text: '哈哈' }));
  assert.ok(Object.keys(contagion.step(contagion.createState({}, { now: T0, persona: 'fish' }), { now, messages: many, bonds: fishB }).groups).length <= 30, '群数有上限');
  const flood = Array.from({ length: 300 }, (_, i) => ({ at: now - 1000 * (300 - i), conv: { key: 'g:大群', type: 'group', name: '大群' }, speakerKey: '名:好友', self: false, text: '哈哈' }));
  assert.ok(contagion.step(contagion.createState({}, { now: T0, persona: 'fish' }), { now, messages: flood, bonds: fishB }).groups['g:大群'].buf.length <= 60, '每个群的缓冲有上限');
  ok('传染：受亲近度影响（熟人在场带得多）、妹妹跟得快散得快姐姐不太受外人影响、戾气往负的推、私聊不算、气氛散了归零、有上限');
}

// ⑩ 传染的体感句 + 快照
{
  const now = T0 + 5 * DAY;
  const bs = befriend(bonds.createState({}, { now: T0, persona: 'fish' }), '名:好友', '好友', 25);
  const room = (name, texts, who) => texts.map((t, i) => ({ at: now - 200e3 + i * 20e3, conv: { key: `g:${name}`, type: 'group', name }, speakerKey: who, self: false, text: t }));
  const up = contagion.step(contagion.createState({}, { now: T0, persona: 'fish' }), { now, messages: room('欢乐谷2024', ['哈哈哈', '笑死', '好耶', '233', '太好笑了', '哈哈', '好玩', '开心'], '名:好友'), bonds: bs });
  const down = contagion.step(contagion.createState({}, { now: T0, persona: 'sister' }), { now, messages: room('吵架群', ['傻逼', '你妈的', '滚出去', '烦死了', '神经病', '恶心', '去死'], 'owner'), bonds: befriend(bonds.createState({}, { now: T0, persona: 'sister' }), '名:x', 'x', 1) });
  const u = keep(contagion.feltLine(up, null, {}));
  const d = keep(contagion.feltLine(down, null, {}));
  assert.ok(u.line.includes('欢乐谷') && !hasDigit(u.line), `${u.line}`);
  assert.ok(d.line && !hasDigit(d.line), `${d.line}`);
  assert.ok(u.line.length > 0 && u.active.length === 1);
  assert.equal(contagion.feltLine(contagion.createState({}, { now: T0, persona: 'fish' }), null, {}).line, '', '没群没感觉');

  const snap = contagion.snapshot(up, {}, { now });
  assert.deepEqual(Object.keys(snap), ['persona', 'at', 'push', 'strongest', 'groups']);
  assert.deepEqual(Object.keys(snap.groups[0]).sort(), ['calm', 'hostility', 'id', 'joy', 'label', 'lastAt', 'liveliness', 'n', 'name', 'push', 'rate', 'speakers', 'susceptibility'].sort());
  assert.ok(!hasDigit(snap.groups[0].id), '群的 id 是指纹不是群号');
  ok('传染：体感句（群名里的数字去掉、不出数字）、快照格式');
}

// ═══════════════════════════ ③ 走神 ═══════════════════════════

/** 造一张假的记忆图谱（/graph 的格式）：事件 n 个、人 5 个，外加不该走的身份、激素、心情点。 */
function fakeGraph(n = 40, { compact = false, now = T0 } = {}) {
  const nodes = [];
  const links = [];
  nodes.push({ id: 'idabcdef01', type: 'identity', label: '我是谁', source: '身份/我自己', recency: 1, importance: 1 }, { id: 'hormone:stress', type: 'entity', entityKind: 'hormone', label: '压力', source: '实体', recency: 1, importance: 0.5 }, { id: 'mood:now', type: 'entity', entityKind: 'mood', label: '心情', source: '心情', recency: 1, importance: 0.5 }, { id: 'tool1', type: 'skill', label: '工具笔记', source: '笔记/工具集', recency: 1, importance: 0.5 });

  for (let i = 0; i < n; i += 1) {
    nodes.push({
      id: `ev${i}`, type: i % 7 === 0 ? 'reflection' : 'event', label: `第${i}件事 号码90000000001`, summary: '', source: i % 2 ? '聊天记录/2026-10-30-群小房子' : '瞬间 · 群里', at: now - i * HOUR,
      recency: 0.5 ** (i / 10), importance: 0.3 + (i % 5) * 0.15, valence: i % 4 === 0 ? 0.8 : 0, emotion: i % 4 === 0 ? 'happy' : null, private: i % 9 === 0,
    });
  }

  for (const [i, name] of ['甲', '乙', '丙', '丁', '戊'].entries()) nodes.push({ id: `person:${name}`, type: 'entity', entityKind: 'person', label: name, source: '实体', recency: 0.5, importance: 0.5, _i: i });

  const idx = new Map(nodes.map((x, i) => [x.id, i]));
  const L = [];
  const add = (a, b, type, w = 0.6) => L.push([a, b, type, w]);

  for (let i = 0; i < n - 1; i += 1) add(`ev${i}`, `ev${i + 1}`, 'adjacent');
  for (let i = 0; i < n - 3; i += 3) add(`ev${i}`, `ev${i + 3}`, 'semantic', 0.7);
  for (let i = 0; i < n; i += 4) add(`ev${i}`, `person:${['甲', '乙', '丙', '丁', '戊'][i % 5]}`, 'mention', 0.5);

  add('ev0', 'idabcdef01', 'core');
  add('ev1', 'mood:now', 'core');

  if (compact) {
    const types = ['core', 'recall', 'shared', 'mention', 'semantic', 'adjacent'];

    return { ok: true, nodes, linkTypes: types, compact: true, links: L.map(([a, b, t, w]) => [idx.get(a), idx.get(b), types.indexOf(t), w]) };
  }

  for (const [a, b, type, w] of L) links.push({ source: a, target: b, type, w });

  return { ok: true, nodes, links };
}

const wcfg = (who, over = {}) => ({ ...wander.WANDER_DEFAULTS, ...wander.WANDER_PERSONAS[who], ...over });

// ⑪ 游走有出处：每一步是图里真有的点、沿着线走、不绕回头、不走身体的点
{
  const plain = wander.normalizeGraph(fakeGraph(40));
  const compact = wander.normalizeGraph(fakeGraph(40, { compact: true }));
  assert.deepEqual([...plain.nodes.keys()].sort(), [...compact.nodes.keys()].sort(), '紧凑格式和普通格式一样');
  assert.equal([...plain.adj.values()].reduce((a, l) => a + l.length, 0), [...compact.adj.values()].reduce((a, l) => a + l.length, 0));

  for (const bad of ['idabcdef01', 'hormone:stress', 'mood:now', 'tool1']) assert.ok(!plain.nodes.has(bad), `${bad} 不能走`);

  assert.ok(!plain.adj.has('idabcdef01') && !(plain.adj.get('ev0') || []).some((e) => e.to === 'mood:now'), '通向不能走的点的线也去掉');
  assert.equal(wander.walkable({ id: 'x', type: 'event', source: '心情 · 今天' }), false);
  assert.equal(wander.walkable({ id: 'recall:abc', type: 'event' }), false);
  assert.equal(wander.walkable({ id: 'a', type: 'event', source: '聊天记录/x' }), true);
  assert.equal(wander.walkable(null), false);

  let thoughts = 0;
  const N = 300;
  const lens = new Set();

  for (let seed = 1; seed <= N; seed += 1) {
    const rng = makeRng(seed);
    const w = wander.walkOnce(plain, { now: T0, seen: {}, rnd: rng.next, cfg: wcfg('fish') });
    assert.ok(w && w.steps.length >= 3 && w.steps.length <= 5, `步数 ${w?.steps.length}`);
    lens.add(w.steps.length);
    assert.equal(new Set(w.visited).size, w.visited.length, '不绕回头');
    assert.notEqual(w.steps[0].type, 'entity', '从一段记忆出发');

    for (const [i, s] of w.steps.entries()) {
      const node = plain.nodes.get(w.visited[i]);
      assert.ok(node, `走到的点图里真有：${w.visited[i]}`);
      assert.equal(s.source, maskDigits(node.source), '出处就是图里那个点的出处');
      assert.ok(s.source.length > 0 && s.label.length > 0 && s.id.length > 0, `每一步有出处和内容：${JSON.stringify(s)}`);

      if (i > 0) {
        assert.ok((plain.adj.get(w.visited[i - 1]) || []).some((e) => e.to === w.visited[i]), `第 ${i} 步是沿着一条线走的`);
        assert.ok(s.via, '写明是怎么连过去的');
      }
    }

    if (w.thought) {
      thoughts += 1;
      const [a, b] = w.thought.pieces;
      assert.notEqual(a.id, b.id);
      assert.ok(w.visited.includes(a.id) && w.visited.includes(b.id), '串出来的想法两头都是走过的记忆');
      assert.ok(plain.nodes.get(a.id).type !== 'entity' && plain.nodes.get(b.id).type !== 'entity', '两头都是记忆不是人名');
      assert.ok(w.thought.link.label && w.thought.line.includes(a.label.slice(0, 3)), '有联系的说法');
    }
  }

  assert.ok(thoughts > N * 0.1 && thoughts < N * 0.9, `偶尔串出想法：${thoughts}/${N}`);
  assert.ok(lens.size >= 2, '每次走的步数不一样');

  // 出处里的长数字抹掉
  const w1 = wander.walkOnce(plain, { now: T0, seen: {}, rnd: makeRng(3).next, cfg: wcfg('sister') });
  assert.ok(!hasLongNumber(JSON.stringify(w1)), '走神记录里没有号码');

  // 起点偏向：情绪强的、新的更容易被想起；刚想起过的暂时不容易再想起
  const two = wander.normalizeGraph({
    nodes: [
      { id: 'A', type: 'event', label: 'A', source: 's', valence: 0.9, recency: 1, importance: 0.8, emotion: 'happy' },
      { id: 'B', type: 'event', label: 'B', source: 's', valence: 0, recency: 0.02, importance: 0.8 },
    ],
    links: [],
  });
  const one = wcfg('fish', { minSteps: 1, maxSteps: 1 });
  const count = (seen) => {
    const c = { A: 0, B: 0 };

    for (let seed = 1; seed <= 400; seed += 1) c[wander.walkOnce(two, { now: T0, seen, rnd: makeRng(seed * 7919).next, cfg: one }).visited[0]] += 1;

    return c;
  };

  const c0 = count({});
  assert.ok(c0.A > c0.B * 1.5, `情绪强又新的先想起：${JSON.stringify(c0)}`);
  const c1 = count({ A: T0 });
  assert.ok(c1.A < c0.A * 0.95, `刚想起过的下次不容易再想起：${c0.A} → ${c1.A}`);
  const twin = wander.normalizeGraph({ nodes: ['A', 'B'].map((id) => ({ id, type: 'event', label: id, source: 's', valence: 0.3, recency: 0.5, importance: 0.5 })), links: [] });
  const tc = { A: 0, B: 0 };

  for (let seed = 1; seed <= 400; seed += 1) tc[wander.walkOnce(twin, { now: T0, seen: { A: T0 }, rnd: makeRng(seed * 104_729).next, cfg: one }).visited[0]] += 1;

  assert.ok(tc.B > tc.A * 1.8, `两个一模一样的点，刚想起过的那个少被想起：${JSON.stringify(tc)}`);
  assert.equal(wander.walkOnce(wander.normalizeGraph({ nodes: [], links: [] }), { now: T0, seen: {}, rnd: Math.random, cfg: one }), null);
  ok('走神：每一步是图里真有的点、沿着线走、有出处、不绕回头、不走身份 / 激素 / 心情 / 工具笔记、偶尔串出想法、起点偏向情绪强的和很久没想起的');
}

// ⑫ 频率受控：闲着、醒着、到点才走，一天有上限，两次之间隔得够远
{
  const g = wander.normalizeGraph(fakeGraph(60));

  for (const who of ['fish', 'sister']) {
    const p = wander.WANDER_PERSONAS[who];
    let s = wander.createState({}, { now: T0, persona: who });
    assert.ok(s.nextAt >= T0 + p.minGapMin * MIN, '刚起来不会马上走神');

    // 条件
    assert.equal(wander.wanderDue(s, { now: T0 + 10 * MIN, idleMs: HOUR }), false, '没到点');
    assert.equal(wander.wanderDue(s, { now: s.nextAt + 1, idleMs: 5 * MIN }), false, '她还在忙（没闲够）');
    assert.equal(wander.wanderDue(s, { now: s.nextAt + 1, idleMs: HOUR, asleep: true }), false, '睡着不走神');
    assert.equal(wander.wanderDue(s, { now: s.nextAt + 1, idleMs: HOUR }), true);
    assert.equal(wander.wanderDue({ ...s, day: '2026-10-20', today: 99 }, { now: s.nextAt + 1, idleMs: HOUR }), false, '今天走够了');

    // 跑两天：每 5 分钟一拍，一直闲着醒着
    const walks = [];
    const perDay = {};
    let calls = 0;

    for (let now = T0; now <= T0 + 2 * DAY; now += 5 * MIN) {
      const before = s.today;
      const day0 = s.day;
      s = wander.step(s, { now, idleMs: 2 * HOUR, asleep: false, graph: g });

      if (s.lastWalk) { walks.push(s.lastWalk.atMs); calls += 1; perDay[s.day] = (perDay[s.day] || 0) + 1; assert.equal(s.today, (day0 === s.day ? before : 0) + 1); }
    }

    assert.ok(calls >= 2, `${who} 两天里总得走几次：${calls}`);

    for (const [day, n] of Object.entries(perDay)) assert.ok(n <= p.maxPerDay, `${who} ${day} 走了 ${n} 次，上限 ${p.maxPerDay}`);
    for (let i = 1; i < walks.length; i += 1) assert.ok(walks[i] - walks[i - 1] >= p.minGapMin * MIN - 1, `${who} 两次之间至少隔 ${p.minGapMin} 分钟`);

    assert.ok(calls <= 2 * 24 * 60 / p.minGapMin + 1, '总数也受间隔限制');
    assert.ok(s.walks.length <= wander.WANDER_DEFAULTS.keepWalks, '只留最近 20 次');
  }

  // 妹妹比姐姐勤快些，但都是「很久才一次」
  const fp = wander.WANDER_PERSONAS.fish;
  const sp = wander.WANDER_PERSONAS.sister;
  assert.ok(fp.minGapMin < sp.minGapMin && fp.maxPerDay >= sp.maxPerDay && fp.minGapMin >= 30 && sp.minGapMin >= 45, '性格参数分开，间隔都不短');

  // 没有图谱：不走，记一次没读到，过 retryMin 再试
  const s = wander.createState({}, { now: T0, persona: 'fish' });
  const due = s.nextAt + 1;
  const miss = wander.step(s, { now: due, idleMs: 2 * HOUR, graph: null });
  assert.equal(miss.misses, 1);
  assert.equal(miss.walks.length, 0);
  assert.equal(miss.nextAt, due + wander.WANDER_DEFAULTS.retryMin * MIN);
  const empty = wander.step(s, { now: due, idleMs: 2 * HOUR, graph: { nodes: [], links: [] } });
  assert.equal(empty.misses, 1, '空图谱也一样');
  const again = wander.step(miss, { now: miss.nextAt + 1, idleMs: 2 * HOUR, graph: g });
  assert.equal(again.walks.length, 1, '读得到了就走');
  assert.ok(wander.step(s, { now: due - 1 * MIN, idleMs: 2 * HOUR, graph: g }).walks.length === 0, '没到点不走');

  // seen 表有上限
  let big = wander.createState({}, { now: T0, persona: 'fish' });
  big.seen = Object.fromEntries(Array.from({ length: 700 }, (_, i) => [`x${i}`, T0 + i]));
  big = wander.step(big, { now: big.nextAt + 1, idleMs: 2 * HOUR, graph: g });
  assert.ok(Object.keys(big.seen).length <= wander.WANDER_DEFAULTS.maxSeen, '走过的点的记号有上限');
  ok('走神：频率受控（闲着醒着到点才走、一天有上限、两次间隔够远、睡着不走、没图谱不走只隔一阵再试）、两人参数分开、状态有上限');
}

// ⑬ 走神只读：不改图谱、取图谱只发 GET、读不到不抛
{
  const raw = deepFreeze(fakeGraph(30, { compact: true }));
  let s = wander.createState({}, { now: T0, persona: 'sister' });
  s = wander.step(s, { now: s.nextAt + 1, idleMs: 2 * HOUR, graph: raw }); // 图谱冻住了，改它就会抛
  assert.equal(s.walks.length, 1, '冻住的图谱也能走（没改它）');

  const calls = [];
  const fetchImpl = async (url, init = {}) => { calls.push({ url: String(url), init });

 return { ok: true, json: async () => ({ ok: true, nodes: [{ id: 'a' }], links: [] }) }; };

  const got = await httpGraphFetcher({ fetchImpl })('whale');
  assert.equal(got.nodes.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, 'GET');
  assert.ok(!('body' in calls[0].init), '没有请求体');
  const u = new URL(calls[0].url);
  assert.equal(u.hostname, '127.0.0.1');
  assert.equal(u.pathname, '/graph');
  assert.equal(u.searchParams.get('brain'), 'whale');
  assert.equal(u.searchParams.get('compact'), '1');
  assert.ok(Number(u.searchParams.get('limit')) > 0 && Number(u.searchParams.get('limit')) <= 1500, '不拉全量');
  assert.equal(await httpGraphFetcher({ fetchImpl: async () => ({ ok: false }) })('sister'), null);
  assert.equal(await httpGraphFetcher({ fetchImpl: async () => { throw new Error('连不上'); } })('sister'), null);
  assert.equal(await httpGraphFetcher({ fetchImpl: async () => ({ ok: true, json: async () => ({ ok: false }) }) })('sister'), null);

  // 源码里没有写文件、没有 POST（走神和取图谱的那两个文件）
  for (const f of ['../src/wander.js', '../src/mind-common.js']) {
    const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!/node:fs|writeFile|appendFile|fetch\(/.test(src), `${f} 是纯函数，不读写文件不联网`);
  }

  const shadowSrc = fs.readFileSync(new URL('../src/mind-shadow.js', import.meta.url), 'utf8');
  assert.ok(!/method:\s*['"](POST|PUT|DELETE|PATCH)/i.test(shadowSrc), '取图谱不发 POST / PUT / DELETE');
  ok('走神只读：不改图谱（冻住了也能走）、取图谱只发 GET 不带请求体不拉全量、读不到返回 null、走神模块不读写文件不联网');
}

// ⑭ 走神的出处补充：没有图谱服务时用「瞬间」拼小图；接进提示的那一行
{
  const eps = [
    { id: 'e1', at: T0, key: 'group:900001', who: '甲', them: ['今天看了个展'], me: ['挺好看'], felt: true },
    { id: 'e2', at: T0 + MIN, key: 'group:900001', who: '乙', them: ['我也想去'], me: [] },
    { id: 'e3', at: T0 + 2 * MIN, key: 'private:900002', who: '90000000003', them: ['晚安'], me: ['晚安'] },
    { id: 'e4', at: T0 + 3 * MIN, key: 'private:900002', who: '老大', them: ['明天见'], me: ['好'] },
  ];
  const g = wander.graphFromEpisodes(eps, { nowMs: T0 + HOUR });
  assert.ok(g.nodes.some((n) => n.id === 'ep:e1') && g.nodes.some((n) => n.id === 'person:甲'));
  assert.ok(!g.nodes.some((n) => /person:9/.test(n.id)), '号码当名字的不建人');
  assert.ok(g.nodes.filter((n) => n.type === 'event').every((n) => !hasLongNumber(n.label) && !hasLongNumber(n.source)), '标签里没有号码');
  assert.equal(g.nodes.find((n) => n.id === 'ep:e3').private, true);
  assert.ok(g.links.some((l) => l.type === 'adjacent' && l.source === 'ep:e1' && l.target === 'ep:e2'));
  const norm = wander.normalizeGraph(g);
  assert.ok(norm.nodes.size >= 4 && norm.adj.size > 0);

  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'a.jsonl'), `${eps.map((e) => JSON.stringify(e)).join('\n')}\nnot json\n`);
  const before = fingerprint(dir);
  const fromDir = graphFromMomentsDir(dir, { nowMs: T0 + HOUR });
  assert.equal(fromDir.nodes.filter((n) => n.type === 'event').length, 4, '坏行跳过');
  assert.deepEqual(fingerprint(dir), before, '读瞬间不改瞬间');
  assert.equal(graphFromMomentsDir(path.join(dir, 'nope')), null);

  // 接进提示的那一行（这次没人调用，写好备用）：只带一次、群里不带私聊的、过了一阵就不带
  const s = wander.createState({}, { now: T0, persona: 'fish' });
  const pieces = (priv) => [{ id: 'a', label: '看了个展', private: priv }, { id: 'b', label: '想去看看', private: false }];
  s.walks = [{ id: 'w1', atMs: T0, at: '', steps: [], thought: { pieces: pieces(true), link: { label: '像是同一件事' }, line: '' } }];
  assert.ok(wander.wanderPromptLine(s, { now: T0 + 10 * MIN }).includes('想说就说'));
  assert.equal(wander.wanderPromptLine(s, { now: T0 + 10 * MIN, where: 'group' }), '', '群里不提私聊里的');
  assert.equal(wander.wanderPromptLine(s, { now: T0 + 5 * HOUR }), '', '过了很久不带');
  assert.equal(wander.wanderPromptLine(wander.markThoughtUsed(s, 'w1'), { now: T0 + 10 * MIN }), '', '带过一次不再带');
  assert.ok(!hasDigit(wander.wanderPromptLine(s, { now: T0 + 10 * MIN })));
  ok('走神：没有图谱服务时用瞬间拼小图（只读、坏行跳过、号码不进标签）、备好的提示行只带一次');
}

// ⑮ 走神的体感句
{
  const s = wander.createState({}, { now: T0, persona: 'fish' });
  s.walks = [{ id: 'w1', atMs: T0, at: '', steps: [], thought: { pieces: [{ id: 'a', label: '看了个展90000000001', private: false }, { id: 'b', label: '想去看看', private: false }], link: { label: '提到' }, line: '' } }];
  const r = keep(wander.feltLine(s, null, {}, { now: T0 + 30 * MIN }));
  assert.ok(r.line.includes('看了个展') && r.line.includes('想去看看') && !hasDigit(r.line), r.line);
  assert.equal(wander.feltLine(s, null, {}, { now: T0 + 5 * HOUR }).line, '', '过了一阵就不说');
  assert.equal(wander.feltLine(wander.createState({}, { now: T0 }), null, {}).line, '');
  const snap = wander.snapshot(s, {}, { now: T0 + 30 * MIN });
  assert.deepEqual(Object.keys(snap), ['persona', 'at', 'today', 'nextAt', 'walks', 'lastThought']);
  assert.ok(snap.lastThought.pieces.length === 2 && !('atMs' in snap.walks[0]));
  ok('走神体感句：刚才串出过想法才说、数字去掉、过了一阵不说；快照格式');
}

// ═══════════════════════════ ④ 熟练度 ═══════════════════════════

const pev = (skill, n, { at = T0, gapMs = 2 * HOUR } = {}) => Array.from({ length: n }, (_, i) => ({ skill, at: at + i * gapMs }));

// ⑯ 熟练度：练了会涨（越熟涨得越慢）、不练会退（不会退回零）
{
  assert.equal(practice.skillOf('mcp__web-search-safe__music_score'), 'score');
  assert.equal(practice.skillOf('novel_write'), 'novel');
  assert.equal(practice.skillOf('mcp__snowluma__qq_send_sticker'), 'sticker');
  assert.equal(practice.skillOf('qq_send_voice'), 'voice');
  assert.equal(practice.skillOf('Write'), 'writing');
  assert.equal(practice.skillOf('rambling_append'), 'writing');
  assert.equal(practice.skillOf('douyin_watch_start'), 'douyin');
  assert.equal(practice.skillOf('bili_video'), 'explore');
  assert.equal(practice.skillOf('qq_post_qzone'), 'qzone');
  assert.equal(practice.skillOf('web_search'), 'search');
  assert.equal(practice.skillOf('qq_mark_read'), '', '认不出的不算一门手艺');
  assert.equal(practice.skillOf(''), '');
  assert.deepEqual(practice.parseSisterToolLine('[2026-10-30T05:57:20.064Z] 用了工具：Write、mcp__x__music_score').map((x) => x.tool), ['Write', 'mcp__x__music_score']);
  assert.deepEqual(practice.parseSisterToolLine('[2026-10-30T05:57:20.064Z] 别的日志'), []);
  assert.equal(practice.parseFishToolLine('{"type":"result","time":"2026-10-30T03:31:46.689Z","tool":"a"}'), null);
  assert.equal(practice.parseFishToolLine('{"type":"call","time":"2026-10-30T03:31:46.643Z","tool":"mcp__a__novel_write"}').tool, 'mcp__a__novel_write');
  assert.equal(practice.parseFishToolLine('不是 json'), null);

  for (const who of ['fish', 'sister']) {
    const c = practice.PRACTICE_PERSONAS[who];
    let s = practice.createState({}, { now: T0, persona: who });
    const levels = [];

    for (let i = 0; i < 40; i += 1) {
      s = practice.step(s, { now: T0 + (i + 1) * 3 * HOUR, events: [{ skill: 'score', at: T0 + (i + 1) * 3 * HOUR - 1000 }] });
      levels.push(s.skills.score.level);
    }

    for (let i = 1; i < levels.length; i += 1) assert.ok(levels[i] > levels[i - 1], '练一回涨一点');

    assert.ok(levels[1] - levels[0] > levels[39] - levels[38], '越熟涨得越慢');
    assert.ok(levels[39] > 0.5 && levels[39] < 1, `${who} 练四十回：${levels[39]}`);
    assert.equal(s.skills.score.sessions, 40);
    const {peak} = s.skills.score;
    const level0 = s.skills.score.level;

    const later = practice.step(s, { now: s.t + 20 * DAY });
    assert.ok(later.skills.score.level < level0 - 0.05 && later.skills.score.level > peak * c.floorShare, `${who} 二十天不练退了一截但没退光：${level0} → ${later.skills.score.level}`);
    const far = practice.step(s, { now: s.t + 3000 * DAY });
    assert.ok(Math.abs(far.skills.score.level - peak * c.floorShare) < 0.01, `${who} 很久不练退到地板（最高水平的几成），不是零：${far.skills.score.level}`);
    assert.equal(far.skills.score.peak, peak, '练到过的最高水平记着');

    // 再练比从头练快（节省效应）：退到地板的人练一回涨得比新手多
    const relearn = practice.step(far, { now: far.t + HOUR, events: [{ skill: 'score', at: far.t }] }).skills.score.level - far.skills.score.level;
    const fresh = practice.step(practice.createState({}, { now: far.t, persona: who }), { now: far.t + HOUR, events: [{ skill: 'score', at: far.t }] }).skills.score.level;
    assert.ok(relearn > 0 && fresh > 0);
  }

  // 练得多的忘得慢
  const mk = (sessions) => ({ v: 1, kind: 'practice', persona: 'fish', t: T0, skills: { score: { level: 0.8, peak: 0.8, sessions, calls: sessions, lastAt: T0, sessionAt: T0, sessionW: 1, t: T0 } } });
  assert.ok(practice.step(mk(80), { now: T0 + 14 * DAY }).skills.score.level > practice.step(mk(2), { now: T0 + 14 * DAY }).skills.score.level + 0.03, '练得多忘得慢');
  ok('熟练度：练了会涨（越熟涨越慢）、不练会退（退到最高水平的几成，不会退回零）、练得多忘得慢、工具名认得出哪门手艺');
}

// ⑰ 熟练度：一回里多次调用只多算一点、两人参数分开、不认得的事件和将来的事件
{
  const one = practice.step(practice.createState({}, { now: T0, persona: 'fish' }), { now: T0 + HOUR, events: pev('novel', 1) });
  const burst = practice.step(practice.createState({}, { now: T0, persona: 'fish' }), { now: T0 + HOUR, events: pev('novel', 8, { gapMs: MIN }) });
  const spread = practice.step(practice.createState({}, { now: T0, persona: 'fish' }), { now: T0 + 30 * HOUR, events: pev('novel', 8, { gapMs: 3 * HOUR }) });
  assert.equal(burst.skills.novel.sessions, 1, '20 分钟内的几次调用算一回');
  assert.equal(burst.skills.novel.calls, 8);
  assert.ok(burst.skills.novel.level > one.skills.novel.level && burst.skills.novel.level < one.skills.novel.level * 1.75 + 1e-9, '一回里多用几次只多算一点，最多 1.75 回');
  assert.equal(spread.skills.novel.sessions, 8);
  assert.ok(spread.skills.novel.level > burst.skills.novel.level * 2.5, '隔开练比挤在一起练进步多');

  const junk = practice.step(practice.createState({}, { now: T0, persona: 'fish' }), { now: T0 + HOUR, events: [{ tool: 'qq_mark_read', at: T0 }, { skill: 'nope', at: T0 }, null, { skill: 'score', at: Number.NaN }, {}] });
  assert.deepEqual(junk.skills, {}, '不认得的不算');
  const future = practice.step(practice.createState({}, { now: T0, persona: 'fish' }), { now: T0 + HOUR, events: [{ tool: 'novel_write', at: T0 + 10 * DAY }] });
  assert.ok(future.skills.novel.lastAt <= T0 + HOUR, '将来的时间压到现在');

  const frozen = deepFreeze(practice.createState({}, { now: T0, persona: 'sister' }));
  practice.step(frozen, { now: T0 + HOUR, events: pev('score', 3) }); // 冻住的状态不被改，改了会抛
  const f = practice.step(practice.createState({}, { now: T0, persona: 'fish' }), { now: T0 + 60 * HOUR, events: pev('score', 20, { gapMs: 3 * HOUR }) });
  const sis = practice.step(practice.createState({}, { now: T0, persona: 'sister' }), { now: T0 + 60 * HOUR, events: pev('score', 20, { gapMs: 3 * HOUR }) });
  assert.ok(f.skills.score.level > sis.skills.score.level, '妹妹上手快');
  const fq = practice.step(f, { now: f.t + 10 * DAY }).skills.score.level / f.skills.score.level;
  const sq = practice.step(sis, { now: sis.t + 10 * DAY }).skills.score.level / sis.skills.score.level;
  assert.ok(sq > fq, `姐姐忘得慢：${sq} vs ${fq}`);
  assert.notDeepEqual(practice.PRACTICE_PERSONAS.fish, practice.PRACTICE_PERSONAS.sister);
  ok('熟练度：一回多次调用只多算一点、隔开练进步多、不认得 / 将来的事件、不改传进来的状态、两人参数分开（妹妹上手快，姐姐忘得慢）');
}

// ⑱ 熟练度的体感句和快照
{
  let s = practice.createState({}, { now: T0, persona: 'fish' });
  s = practice.step(s, { now: T0 + 100 * HOUR, events: [...pev('score', 45, { gapMs: 2 * HOUR }), ...pev('novel', 3, { gapMs: 3 * HOUR }), ...pev('sticker', 1)] });
  const now = s.t;
  const feelOf = (k) => practice.snapshot(s, {}, { now }).skills.find((x) => x.skill === k).felt;
  assert.equal(feelOf('score'), '这个我熟');
  assert.equal(feelOf('novel'), '刚开始摸');
  assert.equal(feelOf('sticker'), '刚开始摸');
  const r = keep(practice.feltLine(s, null, {}, { now }));
  assert.ok(r.line.includes('读谱这个我熟') && !hasDigit(r.line), r.line);

  const rusty = practice.step(s, { now: now + 40 * DAY });
  const rr = keep(practice.feltLine(rusty, null, {}, { now: rusty.t }));
  assert.ok(/生疏/.test(rr.line) && rr.line.includes('读谱'), `久不练：${rr.line}`);
  assert.ok(rr.shown.length <= 2);

  // 上手中的
  let mid = practice.createState({}, { now: T0, persona: 'sister' });
  mid = practice.step(mid, { now: T0 + 60 * HOUR, events: pev('writing', 9, { gapMs: 3 * HOUR }) });
  const midFeel = practice.skillFeel(mid.skills.writing, mid.t, {}, 'sister');
  assert.ok(['慢慢上手了', '刚开始摸', '这个我熟'].includes(midFeel));
  assert.equal(practice.feltLine(practice.createState({}, { now: T0 }), null, {}).line, '', '什么都没练过没感觉');

  const snap = practice.snapshot(s, {}, { now });
  assert.deepEqual(Object.keys(snap), ['persona', 'at', 'best', 'skills']);
  assert.deepEqual(Object.keys(snap.skills[0]).sort(), ['calls', 'felt', 'label', 'lastAt', 'level', 'peak', 'sessions', 'skill'].sort());
  assert.equal(snap.best, '读谱');
  assert.ok(snap.skills.every((x, i, a) => i === 0 || a[i - 1].level >= x.level), '按熟练度排');
  ok('熟练度体感句：最熟的「这个我熟」、久不练「有点生疏了」、不出数字；快照格式');
}

// ═══════════════════════════ ⑤ 神经通路图的数据表 + 快照格式 ═══════════════════════════

// ⑲ NODES / EDGES 格式
{
  const mods = { bonds, contagion, wander, practice };
  const nerveIds = new Set(NERVE_NODES.map((n) => n.id));
  const modulatorIds = new Set(Object.keys(MODULATORS));
  const edgeIds = new Set();
  // 目前 nerves.js 里还没有的节点：模块上线挂进去时要新建（或者换成 nerves 里已有的别名）。写死在这里，多了少了都提醒。
  const needNew = new Set();

  for (const [name, m] of Object.entries(mods)) {
    assert.deepEqual(validateWiring(m.NODES, m.EDGES, [...nerveIds, ...modulatorIds]), [], `${name} 的数据表合格`);
    assert.ok(Object.isFrozen(m.NODES) && Object.isFrozen(m.EDGES));
    assert.ok(m.NODES.every((n) => n.module === name) && m.EDGES.every((e) => e.module === name), '每条都写明哪个模块的');
    assert.ok(m.EDGES.every((e) => e.id === `${name}:${e.from}>${e.to}`), '边的 id 是 模块:起点>终点');
    assert.ok(m.NODES.every((n) => /（|\(/.test(n.area)), '节点写了对应的人体部位');

    for (const e of m.EDGES) { assert.ok(!edgeIds.has(e.id), `边 id 重复 ${e.id}`); edgeIds.add(e.id); }

    for (const n of m.NODES) if (!nerveIds.has(n.id) && !modulatorIds.has(n.id)) needNew.add(n.id);

    // 点亮的通路都在自己的表里
    const sample = { bonds: [{ good: 0.7, bad: 0.5 }, { type: 'cold', strength: 0.3 }], contagion: [{ valence: -0.5, arousal: 0.5 }, { valence: 0.5, arousal: 0.1 }], wander: [{ steps: [1, 2, 3, 4] }], practice: [0, 0.5, 1] }[name];
    const ids = new Set(m.EDGES.map((e) => e.id));

    for (const x of sample) {
      const ps = m.pulsesOf(x);
      assert.ok(ps.length > 0, `${name} 有脉冲`);

      for (const p of ps) { assert.ok(ids.has(p.edge), `${name} 脉冲的通路 ${p.edge} 不在自己的表里`); assert.ok(p.strength >= 0 && p.strength <= 1); }
    }
  }

  assert.deepEqual([...needNew].sort(), ['motor', 'mpfc', 'pfc', 'snc', 'tpj'], `nerves.js 里还没有的节点（要新建或换别名）：${[...needNew]}`);
  assert.deepEqual(mods.bonds.pulsesOf({ good: 0, bad: 0 }), []);
  assert.deepEqual(mods.contagion.pulsesOf({ valence: 0, arousal: 0 }), []);
  assert.deepEqual(mods.wander.pulsesOf(null), []);

  // nerves.js 已经给这四样留好挂载点
  for (const slot of ['bonds', 'contagion', 'wander', 'practice']) assert.ok(SLOTS[slot], `nerves.js 有「${slot}」挂载点`);

  const w = mindWiring();
  assert.deepEqual(validateWiring(w.nodes, w.edges, [...nerveIds, ...modulatorIds]), []);
  assert.equal(w.edges.length, Object.values(mods).reduce((a, m) => a + m.EDGES.length, 0));
  assert.equal(new Set(w.nodes.map((n) => n.id)).size, w.nodes.length, '合起来按 id 去重');
  assert.ok(w.nodes.find((n) => n.id === 'pfc').modules.length >= 3, '前额叶在好几个模块里出现，合并成一个');
  assert.ok(validateWiring([{ id: 'Bad', name: 'x', area: 'y', kind: 'zzz', module: 'm' }], [{ id: 'e', from: 'a', to: 'b', delayMs: -1, sign: 'x', weight: 2, mode: 'q' }]).length >= 6, '坏格式查得出来');
  ok('神经通路图数据表：四个模块的 NODES / EDGES 格式合格（id 唯一、延迟 / 兴奋抑制 / 权重 / 广播都对）、写明人体部位、脉冲都落在自己的表里、nerves.js 有挂载点、合并去重');
}

// ═══════════════════════════ ⑥ 影子驱动 mind-shadow ═══════════════════════════

/** 搭一个假的世界：聊天记录、工具记录、激素文件、瞬间。返回各路径。 */
function world(who, { asleep = false } = {}) {
  const root = tmp();
  const w = {
    root,
    stateDir: path.join(root, who === 'fish' ? 'state' : 'sister/state'),
    chat: path.join(root, 'chat'),
    moments: path.join(root, 'moments'),
    bonds: path.join(root, 'index', '亲近.json'),
    tools: [path.join(root, 'tools', 'a.log')],
    hormone: path.join(root, 'hormones.json'),
  };

  for (const d of [w.stateDir, w.chat, w.moments, path.dirname(w.tools[0])]) fs.mkdirSync(d, { recursive: true });

  fs.writeFileSync(w.hormone, JSON.stringify({ hormones: { asleep } }));

  return w;
}

const line = (hm, who, text) => `- ${hm} **${who}**：${text}\n`;
const opts = (who, w, over = {}) => ({
  who, root: w.root, stateDir: w.stateDir, chatLogDir: w.chat, momentsDir: w.moments, bondsFile: w.bonds, toolFiles: w.tools, hormoneFile: w.hormone,
  skewMs: () => 0, ...over,
});

// ⑳ 妹妹：读聊天记录和工具记录，写 state/mind-fish.*，亲近存进（假的）脑子/.索引
{
  const w = world('fish');
  const day = '2026-10-30';
  let host = Date.parse('2026-10-30T05:00:00Z'); // 北京时间 13:00
  const errors = [];
  fs.writeFileSync(path.join(w.chat, `${day}-老大.md`), `# 小鲸鱼和老大\n\n${line('12:00', '老大', '小鲸鱼早呀，注意身体')}${line('12:01', '小鲸鱼', '早')}${line('12:02', '老大', '你真棒，好厉害')}`);
  fs.writeFileSync(path.join(w.chat, `${day}-群小房子.md`), `# 小房子\n\n${line('12:50', '姐姐', '哈哈哈 笑死我了')}${line('12:50', '老大', '好耶')}${line('12:51', '姐姐', '233')}`);
  fs.writeFileSync(path.join(w.chat, `${day}-群群B.md`), `# 养鱼群\n\n${line('12:20', '甲鱼', '今天天气不错')}${line('12:21', '甲鱼', '小鲸鱼你在吗')}${line('12:21', '小鲸鱼', '在')}${line('12:25', '乙鱼', '傻逼')}${line('12:26', '甲鱼', '哈哈哈')}`);
  fs.writeFileSync(path.join(w.chat, `${day}-群90000000007.md`), `# 没名字的群\n\n${line('12:30', '90000000011', '哈哈哈 笑死')}${line('12:30', '用户90000000012', '好耶')}`);
  fs.writeFileSync(path.join(w.chat, `${day}-私聊90000000013.md`), `# 私聊\n\n${line('12:40', '90000000013', '你好呀')}${line('12:41', '小鲸鱼', '嗯你好')}`);
  fs.writeFileSync(path.join(w.chat, `${day}-说说.md`), `# 说说\n\n${line('12:45', '小鲸鱼', '发了条说说')}`);
  fs.writeFileSync(w.tools[0], `${[0, 1, 2, 3].map((i) => JSON.stringify({ type: 'call', time: new Date(host - (200 - i * 45) * MIN).toISOString(), key: 'x', tool: 'mcp__novel__novel_write', args: '{}' })).join('\n')  }\n`);

  const before = fingerprint(w.root);
  const sh = createMindShadow(opts('fish', w, { clock: () => host, onError: (e) => errors.push(e), fetchGraph: async () => null }));

  for (const f of Object.values(sh.files).flat()) assert.ok(f.startsWith(w.root), `所有路径都在临时目录里：${f}`);

  const l1 = await sh.tick();
  assert.deepEqual(errors, []);
  assert.ok(l1 && l1.n.msgs >= 15 && l1.n.tools === 4, `读到消息和工具：${JSON.stringify(l1?.n)}`);
  assert.equal(l1.who, 'fish');
  assert.ok(fs.existsSync(path.join(w.stateDir, 'mind-fish.json')) && fs.existsSync(path.join(w.stateDir, 'mind-fish.jsonl')) && fs.existsSync(path.join(w.stateDir, 'mind-fish.state.json')), '写 mind-fish.json / .jsonl / .state.json');
  assert.ok(fs.existsSync(w.bonds), '亲近度存进脑子/.索引/亲近.json（这里是假脑子）');

  const snap = JSON.parse(fs.readFileSync(path.join(w.stateDir, 'mind-fish.json'), 'utf8'));
  assert.deepEqual(Object.keys(snap).sort(), ['asleep', 'at', 'bonds', 'contagion', 'felt', 'graphFrom', 'idleMin', 'name', 'practice', 'pulses', 'shadow', 'updatedAt', 'v', 'wander', 'who'].sort(), '快照字段');
  assert.equal(snap.shadow, true);
  assert.deepEqual(Object.keys(snap.felt).sort(), ['bonds', 'contagion', 'practice', 'wander']);
  assert.ok(['老大', '老爹'].includes(snap.bonds.closest), `跟谁最亲：他（她现在的叫法）${snap.bonds.closest}`); // 2026-11-21 owner 名字跟她现在的叫法
  assert.ok(snap.bonds.people.some((p) => p.name === '甲鱼'), '群友认出来了');
  assert.ok(!snap.bonds.people.some((p) => /^乙鱼$/.test(p.name) && p.count > 0), '没冲她来的只是看见');
  const owner = snap.bonds.people.find((p) => p.name === '老大' || p.name === '老爹'); // 2026-11-21 名字跟她现在的叫法
  assert.ok(owner.closeness > 0.8 && owner.count >= 1);
  const room = snap.contagion.groups.find((g) => g.name === '小房子');
  assert.ok(room && room.joy > 0, '小房子里的气氛认出来了');
  assert.ok(snap.contagion.groups.some((g) => g.name === '一个群'), '没名字的群叫「一个群」');
  assert.ok(snap.bonds.people.some((p) => p.name === '一位没留名字的'), '没名字的人叫「一位没留名字的」');
  assert.equal(snap.practice.skills[0].label, '写书');
  assert.equal(snap.practice.skills[0].sessions, 4, '四次调用隔 45 分钟，超过 20 分钟，每次都算一回');
  assert.ok(snap.practice.skills[0].calls === 4);

  // 号码不出现在任何输出里（快照、日志、亲近文件、状态文件），体感句里没有数字
  for (const f of [path.join(w.stateDir, 'mind-fish.json'), path.join(w.stateDir, 'mind-fish.jsonl'), w.bonds, path.join(w.stateDir, 'mind-fish.state.json')]) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!/9000000\d{4}/.test(text), `${path.basename(f)} 里有号码`);
  }

  for (const f of [path.join(w.stateDir, 'mind-fish.json'), path.join(w.stateDir, 'mind-fish.jsonl')]) assert.ok(!hasLongNumber(fs.readFileSync(f, 'utf8')), `${path.basename(f)} 里有五位以上的数字`);

  for (const v of Object.values(snap.felt)) { allFelt.push(v); assert.ok(!hasDigit(v)); }

  // 只读：聊天记录、工具记录、激素文件、瞬间一个字节都没动
  const after = fingerprint(w.root);

  for (const [f, h] of Object.entries(before)) assert.equal(after[f], h, `${f} 被改了`);

  assert.deepEqual(Object.keys(after).filter((f) => !(f in before)).filter((f) => !/^(state|index)[\\/]/.test(f)), [], '只在 state/ 和 index/ 下新建文件');

  // 接着读：只读新写的行，半行等写完
  host += 5 * MIN;
  assert.equal(await sh.tick(), null, '没有新消息、没到心跳时间：不重复算也不写');
  fs.appendFileSync(path.join(w.chat, `${day}-老大.md`), `${line('12:50', '老大', '嗯')}- 12:51 **老大**：写了一半`);
  host += 5 * MIN;
  const l3 = await sh.tick();
  assert.equal(l3.n.msgs, 1, '半行不算，等补齐');
  fs.appendFileSync(path.join(w.chat, `${day}-老大.md`), '\n');
  host += 5 * MIN;
  assert.equal((await sh.tick()).n.msgs, 1, '补齐后算一条');

  // 重启接着算：亲近度还在，进度还在，不重读
  const closeBefore = JSON.parse(fs.readFileSync(w.bonds, 'utf8')).state.people.owner.close;
  const sh2 = createMindShadow(opts('fish', w, { clock: () => host, onError: (e) => errors.push(e), fetchGraph: async () => null }));
  host += 5 * MIN;
  const l4 = await sh2.tick();
  assert.equal(l4 === null || l4.n.msgs === 0, true, '重启后不重读');
  assert.ok(Math.abs(JSON.parse(fs.readFileSync(w.bonds, 'utf8')).state.people.owner.close - closeBefore) < 0.05, '亲近度重启后接着算');
  assert.deepEqual(errors, []);
  ok('影子驱动（妹妹）：读聊天记录和工具记录，写 mind-fish.json / .jsonl / .state.json 和亲近文件，只读不改她的文件，号码不进任何输出，半行等补齐，重启接着算');
}

// ㉑ 姐姐：写到 sister/state/，自己的名字和对家里人的叫法
{
  const w = world('sister');
  const day = '2026-10-30';
  const host = Date.parse('2026-10-30T05:00:00Z');
  fs.writeFileSync(path.join(w.chat, `${day}-老大.md`), `# 克劳德姐姐和老大\n\n${line('12:00', '老大', '姐姐早')}${line('12:01', '姐姐', '早')}${line('12:02', '老大', '你真棒')}`);
  fs.writeFileSync(path.join(w.chat, `${day}.md`), `# 克劳德姐姐和小鲸鱼\n\n${line('12:10', '小鲸鱼', '姐姐在吗')}${line('12:11', '姐姐', '在')}${line('12:12', '小鲸鱼', '好耶')}`);
  fs.writeFileSync(w.tools[0], `[${new Date(host - 3 * HOUR).toISOString()}] 用了工具：mcp__web-search-safe__music_score、Write\n[${new Date(host - 2 * HOUR).toISOString()}] 别的日志\n`);
  const errors = [];
  const sh = createMindShadow(opts('sister', w, { clock: () => host, onError: (e) => errors.push(e), fetchGraph: async () => null }));
  const l = await sh.tick();
  assert.deepEqual(errors, []);
  assert.equal(l.who, 'sister');
  assert.ok(fs.existsSync(path.join(w.stateDir, 'mind-sister.json')) && fs.existsSync(path.join(w.stateDir, 'mind-sister.jsonl')), '姐姐写 sister/state/mind-sister.*');
  assert.ok(w.stateDir.includes('sister'));
  const snap = sh.snapshot();
  assert.equal(snap.who, 'sister');
  const names = snap.bonds.people.filter((p) => p.kind === 'family').map((p) => p.name).sort();
  assert.deepEqual(names, ['小鲸鱼', '老大'], '家里人是老大和小鲸鱼');
  assert.ok(snap.bonds.people.find((p) => p.name === '小鲸鱼').count >= 1, '姐妹私聊算来往');
  assert.deepEqual(snap.practice.skills.map((s) => s.label).sort(), ['写东西', '读谱'], '从「用了工具：」那行认手艺');
  assert.equal(l.n.tools, 2);
  ok('影子驱动（姐姐）：写 sister/state/mind-sister.*，家里人是老大和小鲸鱼，从 sister.log 的「用了工具：」行统计熟练度');
}

// ㉒ 走神进影子：只在闲着醒着到点时去取图谱，取不到用瞬间，睡着不取
{
  for (const who of ['fish', 'sister']) {
    const w = world(who);
    const day = '2026-10-30';
    let host = Date.parse('2026-10-30T02:00:00Z');
    fs.writeFileSync(path.join(w.chat, `${day}-老大.md`), `# t\n\n${line('09:50', '老大', '早')}${line('09:51', who === 'fish' ? '小鲸鱼' : '姐姐', '早')}`);
    let fetched = 0;
    const brainIds = [];
    const fetchGraph = async (id) => { fetched += 1; brainIds.push(id);

 return fakeGraph(40, { compact: true, now: host }); };

    const sh = createMindShadow(opts(who, w, { clock: () => host, fetchGraph }));
    const p = wander.WANDER_PERSONAS[who];
    const walks = [];

    for (let i = 0; i < 24 * 12; i += 1) {
      const l = await sh.tick();

      if (l?.wander) walks.push(l);

      host += 5 * MIN;
    }

    assert.ok(walks.length > 0, `${who} 一天里走过神`);
    assert.ok(fetched === walks.length, `${who} 只在要走的时候取图谱（${fetched} 次取，${walks.length} 次走）`);
    const perDay = {};

    for (const l of walks) perDay[l.bj.slice(0, 5)] = (perDay[l.bj.slice(0, 5)] || 0) + 1;

    for (const [d, n] of Object.entries(perDay)) assert.ok(n <= p.maxPerDay, `${who} ${d} 取了 ${n} 次图谱，每天上限 ${p.maxPerDay}`);

    assert.ok(Object.keys(perDay).length >= 2, '这一天一夜跨了两个北京日期');
    assert.deepEqual([...new Set(brainIds)], [who === 'fish' ? 'whale' : 'sister'], '取的是自己的脑子');
    assert.ok(walks.every((l) => l.wander.from === 'graph' && l.wander.steps.length >= 3 && l.wander.steps.every((s) => s.id && s.label && s.source)));
    assert.ok(walks.every((l) => !hasLongNumber(JSON.stringify(l))), '走神记录里没有号码');
    assert.ok(sh.snapshot().wander.walks.length > 0);
    assert.equal(sh.snapshot().wander.walks.length, Math.min(8, walks.length), '快照给最近几次');
    const st = JSON.parse(fs.readFileSync(path.join(w.stateDir, `mind-${who}.state.json`), 'utf8'));
    assert.ok(st.wander.walks.length <= 20);
  }

  // 睡着：不取也不走
  {
    const w = world('fish', { asleep: true });
    let host = Date.parse('2026-10-30T02:00:00Z');
    let fetched = 0;
    const sh = createMindShadow(opts('fish', w, { clock: () => host, fetchGraph: async () => { fetched += 1;

 return fakeGraph(); } }));

    for (let i = 0; i < 12 * 8; i += 1) { await sh.tick(); host += 5 * MIN; }

    assert.equal(fetched, 0, '睡着不走神也不去取图谱');
    assert.equal(sh.snapshot().asleep, true);
    // 醒了就可以
    fs.writeFileSync(w.hormone, JSON.stringify({ hormones: { asleep: false } }));

    for (let i = 0; i < 12 * 8 && fetched === 0; i += 1) { await sh.tick(); host += 5 * MIN; }

    assert.ok(fetched >= 1, '醒了之后走神');
  }

  // 图谱服务不在：用瞬间拼小图
  {
    const w = world('sister');
    let host = Date.parse('2026-10-30T02:00:00Z');
    const eps = Array.from({ length: 8 }, (_, i) => ({ id: `e${i}`, at: host - (10 - i) * HOUR, key: 'group:900001', who: i % 2 ? '甲' : '乙', them: [`说了第${i}件事`], me: [], felt: i % 3 === 0 }));
    fs.writeFileSync(path.join(w.moments, 'x.jsonl'), `${eps.map((e) => JSON.stringify(e)).join('\n')}\n`);
    const sh = createMindShadow(opts('sister', w, { clock: () => host, fetchGraph: async () => { throw new Error('服务不在'); } }));
    let got = null;

    for (let i = 0; i < 12 * 30 && !got; i += 1) { const l = await sh.tick();

 if (l?.wander) got = l;

 host += 5 * MIN; }

    assert.ok(got && got.wander.from === 'moments', '图谱服务不在：用瞬间拼小图');
    assert.ok(got.wander.steps.every((s) => s.source.startsWith('瞬间') || s.source === '实体'));
  }

  // 图谱也没有、瞬间也没有：不走，不抛
  {
    const w = world('fish');
    let host = Date.parse('2026-10-30T02:00:00Z');
    const errors = [];
    const sh = createMindShadow(opts('fish', w, { clock: () => host, fetchGraph: async () => null, onError: (e) => errors.push(e) }));

    for (let i = 0; i < 12 * 6; i += 1) { await sh.tick(); host += 5 * MIN; }

    assert.deepEqual(errors, []);
    assert.equal(sh.snapshot().wander.walks.length, 0);
    assert.ok(JSON.parse(fs.readFileSync(path.join(w.stateDir, 'mind-fish.state.json'), 'utf8')).wander.misses >= 1, '记下读不到的次数');
  }

  ok('走神进影子：闲着醒着到点才取图谱、取自己脑子的图、一天有上限、睡着不取、服务不在用瞬间拼、都没有就不走（不抛）');
}

// ㉓ 上限：日志轮转、一行大小、心跳；坏文件和写不下都不抛
{
  const w = world('fish');
  const day = '2026-10-30';
  let host = Date.parse('2026-10-30T05:00:00Z');
  const sh = createMindShadow(opts('fish', w, { clock: () => host, fetchGraph: async () => null, limits: { logBytes: 3000, lineBytes: 1500, heartbeatMs: HOUR } }));
  const chat = path.join(w.chat, `${day}-老大.md`);
  fs.writeFileSync(chat, '# t\n\n');

  // 没事的时候：第一拍一行心跳，之后一小时才一行
  await sh.tick();
  const logFile = path.join(w.stateDir, 'mind-fish.jsonl');
  const count = () => fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).length;
  assert.equal(count(), 1);

  for (let i = 0; i < 5; i += 1) { host += 5 * MIN; await sh.tick(); }

  assert.equal(count(), 1, '没事不写');
  host += HOUR;
  await sh.tick();
  assert.equal(count(), 2, '每小时一行心跳');

  // 有事就写，写多了轮转，只留一份旧的
  for (let i = 0; i < 80; i += 1) {
    host += 5 * MIN;
    fs.appendFileSync(chat, line(`${String(13 + Math.floor((i * 5) / 60)).padStart(2, '0')}:${String((i * 5) % 60).padStart(2, '0')}`, '老大', `第${i}句 你真棒`));
    await sh.tick();
  }

  const files = fs.readdirSync(w.stateDir).filter((f) => f.startsWith('mind-fish'));
  assert.ok(files.includes('mind-fish.1.jsonl'), '超过上限轮转');
  assert.ok(!files.some((f) => /\.2\.jsonl$/.test(f)), '只留一份旧的');
  assert.ok(fs.statSync(logFile).size < 3000 + 1500 + 10, '当前日志不超过上限太多');
  assert.ok(fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).every((l) => Buffer.byteLength(l) <= 1500), '每行不超过一行的上限');

  // 一行太大会被砍短：硬塞很多人
  const w2 = world('fish');
  const host2 = Date.parse('2026-10-30T05:00:00Z');
  fs.writeFileSync(path.join(w2.chat, `${day}-群吵闹.md`), `# t\n\n${Array.from({ length: 60 }, (_, i) => line('12:00', `人${i}`, '小鲸鱼你好')).join('')}`);
  const sh2 = createMindShadow(opts('fish', w2, { clock: () => host2, fetchGraph: async () => null, limits: { lineBytes: 900 } }));
  const big = await sh2.tick();
  assert.ok(big);
  assert.ok(fs.readFileSync(path.join(w2.stateDir, 'mind-fish.jsonl'), 'utf8').split('\n').filter(Boolean).every((l) => Buffer.byteLength(l) <= 900 && JSON.parse(l).who === 'fish'), '一行太大就砍短，还是合法的 JSON');

  // 亲近文件里的人数有上限（用小上限验证）
  assert.ok(Object.keys(JSON.parse(fs.readFileSync(w2.bonds, 'utf8')).state.people).length <= bonds.BOND_DEFAULTS.maxPeople);
  assert.ok(MIND_LIMITS.readBytesPerTick > 0 && MIND_LIMITS.maxConvCtx > 0);

  // 坏文件
  const w3 = world('sister');
  fs.writeFileSync(path.join(w3.stateDir, 'mind-sister.state.json'), '{坏的');
  fs.writeFileSync(path.join(w3.stateDir, 'mind-sister.json'), 'xx');
  fs.mkdirSync(path.dirname(w3.bonds), { recursive: true });
  fs.writeFileSync(w3.bonds, '[[[');
  const errors = [];
  const sh3 = createMindShadow(opts('sister', w3, { clock: () => host2, fetchGraph: async () => null, onError: (e) => errors.push(e) }));
  assert.ok(await sh3.tick(), '坏的状态文件当没有');
  assert.deepEqual(errors, []);
  JSON.parse(fs.readFileSync(w3.bonds, 'utf8'));

  // 写不下：stateDir 的上一级是个文件
  const w4 = world('fish');
  fs.writeFileSync(path.join(w4.root, 'blocker'), 'x');
  const errs4 = [];
  const sh4 = createMindShadow(opts('fish', w4, { stateDir: path.join(w4.root, 'blocker', 'sub'), clock: () => host2, fetchGraph: async () => null, onError: (e) => errs4.push(e) }));
  assert.equal(await sh4.tick(), null, '写不下来返回 null，不抛');
  assert.equal(errs4.length, 1);
  assert.equal(await createMindShadow(opts('fish', w4, { chatLogDir: path.join(w4.root, '不存在'), clock: () => host2, fetchGraph: async () => null })).tick() !== undefined, true, '聊天记录目录不存在也不抛');

  assert.throws(() => createMindShadow({ who: 'nobody' }), /fish 或 sister/);
  ok('上限：日志超过上限轮转只留一份旧的、一行太大砍短仍是合法 JSON、没事每小时一行心跳；坏文件 / 写不下 / 目录不存在都不抛');
}

// ㉔ 开关：enabled:false 什么都不做；开着的定时器 unref
{
  const w = world('fish');
  const off = startMindShadow({ ...opts('fish', w, {}), enabled: false });
  assert.equal(off.shadow, null);
  off.stop();
  assert.deepEqual(fs.readdirSync(w.stateDir), [], 'enabled:false 不写任何文件');

  const errors = [];
  const bad = startMindShadow({ who: 'nobody', onError: (e) => errors.push(e) });
  assert.equal(bad.shadow, null);
  assert.equal(errors.length, 1, '参数不对走 onError，不抛');

  const on = startMindShadow({ ...opts('sister', w, {}), intervalMs: 60e3, firstDelayMs: 3600e3 });
  assert.ok(on.shadow && typeof on.stop === 'function');
  on.stop();
  ok('开关：enabled:false 什么都不写；参数不对走 onError 不抛；定时器可以停（unref，不拖住进程）');
}

// ㉕ 聊天记录文件名 / 行的解析、号码抹除工具
{
  const c = (f) => convOfChatLog(f, { houseGroups: ['小房子'] });
  assert.deepEqual([c('2026-10-30-老大.md').key, c('2026-10-30-老大.md').type], ['p:owner', 'private']);
  assert.equal(c('2026-10-30-姐姐.md').key, 'p:sister');
  assert.equal(c('2026-10-30.md').key, 'p:sister', '姐姐那边姐妹私聊的文件没有后缀');
  assert.equal(c('2026-10-30-群小房子.md').house, true);
  assert.equal(c('2026-10-30-群群B.md').house, false);
  assert.equal(c('2026-10-30-说说.md').skip, true);
  assert.equal(c('2026-10-30-抖音老大.md').key, 'dy:owner');
  const numGroup = c('2026-10-30-群90000000007.md');
  assert.ok(numGroup.key.startsWith('g#') && !hasDigit(numGroup.key) && numGroup.name === '一个群', `数字群名换成指纹：${numGroup.key}`);
  assert.equal(c('readme.md'), null);
  assert.ok(!hasLongNumber(c('2026-10-30-私聊90000000013.md').key + c('2026-10-30-私聊90000000013.md').name));

  const persona = { name: '小鲸鱼', selfName: '小鲸鱼', sisterNames: ['姐姐'] };
  const m = parseChatLine('- 12:00 **老大**：你好', c('2026-10-30-老大.md'), persona);
  assert.equal(m.at, Date.parse('2026-10-30T04:00:00Z'), '北京时间 12:00 = 04:00Z');
  assert.equal(m.speakerKey, 'owner');
  assert.equal(parseChatLine('- 12:00 **小鲸鱼**：嗯', c('2026-10-30-老大.md'), persona).self, true);
  assert.equal(parseChatLine('- 12:00 **姐姐**：嗯', c('2026-10-30-老大.md'), persona).speakerKey, 'sister');
  assert.equal(parseChatLine('# 标题', c('2026-10-30-老大.md'), persona), null);
  assert.equal(parseChatLine('- 12:00 **老大**：嗯', c('2026-10-30-说说.md'), persona), null);
  assert.ok(Number.isNaN(realMsOfBj('坏的', '12:00')));

  assert.equal(maskDigits('号 90000000001 和 1234'), '号 … 和 1234');
  assert.equal(stripDigits('第3名 4号'), '第名 号');
  assert.ok(/^[a-p]+$/.test(hashKey('90000000001')), '指纹只有字母');
  assert.equal(hashKey('a'), hashKey('a'));
  assert.notEqual(hashKey('a'), hashKey('b'));
  assert.deepEqual(displayName('90000000001'), { name: '一位没留名字的', numeric: true });
  assert.equal(displayName('用户90000000001').name, '用户…');
  assert.deepEqual(deepMask({ id: 'imp:0123456789abcdef', name: '甲90000000001', list: ['90000000002'], n: 90_000_000_003, 'k90000000004': 1 }), { id: 'imp:0123456789abcdef', name: '甲…', list: ['…'], n: 90_000_000_003, 'k…': 1 }, '十六进制 id 不动，其余号码抹掉');
  assert.equal(deepMask({ id: '90000000001' }).id, '…', '纯数字的 id 当号码抹');
  ok('聊天记录文件名 / 行的解析（北京时间、数字群名换指纹、小房子）、号码抹除工具');
}

// ㉖ 全部体感句统一查数字；建的目录都清掉
{
  assert.ok(allFelt.length >= 10, `收集到的体感句：${allFelt.length}`);

  for (const s of allFelt) assert.ok(!hasDigit(s) && !/[%％]/.test(s), `体感句里有数字：${s}`);

  const rooted = createBrains(tmpDirs[0]);
  assert.ok(rooted.PROJECT_ROOT.startsWith(os.tmpdir()), '测试里的脑子路径在临时目录');

  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });

  ok(`体感句统一查：${allFelt.length} 句都没有数字；临时目录已清`);
}

// 2026-11-20 家里人的保底 30 天一点点拿掉
{
  const k = { floor: 0.78 };
  assert.equal(bonds.floorAt(k, Date.parse('2026-11-19T12:00:00+08:00')), 0.78, '11-20 之前还是原来的下限');
  const mid = bonds.floorAt(k, Date.parse('2026-12-05T00:00:00+08:00'));
  assert.ok(mid > 0.3 && mid < 0.45, '半个月降一半');
  assert.equal(bonds.floorAt(k, Date.parse('2026-12-21T00:00:00+08:00')), 0, '30 天后没有下限');
  assert.equal(bonds.floorAt({ floor: 0 }, Date.now()), 0, '外人本来就是 0');
  ok('家里人保底：11-20 起 30 天线性降到 0');
}

console.log(`\n关系和心智：${passed} 组全部通过`);

// 2026-11-21 老大：「怎么一个老大一个老爹？不都是我吗？」——他的几个叫法认成同一个人，分出去的并回来
{
  const ms = await import('../src/mind-shadow.js');
  const st = { people: { owner: { name: '老大', kind: 'family', close: 0.9, count: 10, lastAt: 1, glow: 0 }, '名:老爹': { name: '老爹', kind: 'other', close: 0.5, count: 5, lastAt: 9, glow: 0.7 }, '名:甲鱼': { name: '甲鱼', count: 1 } } };
  assert.equal(ms.mergeOwnerAliases(st, ['老大', '老爹', '主人'], '老爹'), 1);
  assert.deepEqual(Object.keys(st.people).sort(), ['owner', '名:甲鱼'].sort());
  assert.equal(st.people.owner.count, 15);
  assert.equal(st.people.owner.lastAt, 9);
  assert.equal(st.people.owner.close, 0.9, '亲近按家里人那条，不搬外人那套');
  assert.equal(st.people.owner.name, '老爹');
  const msg = ms.parseChatLine('- 10:20 **老爹**：我回来了', { day: '2026-11-21', key: 'private:1', skip: false }, { name: '小鲸鱼', selfName: '小鲸鱼', sisterNames: ['姐姐'], ownerNames: ['老大', '老爹', '主人'] });
  assert.equal(msg.speakerKey, 'owner', '聊天记录里写老爹也是他');
  console.log('✅ 他的几个叫法认成同一个人，以前分出去的并回来');
}
