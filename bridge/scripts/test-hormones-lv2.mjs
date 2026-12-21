// 激素 lv2 影子通道 + 原因记录（2026-10-31 Augusta：激素的涨落要有迹可循；src/hormones-lv2.js、src/hormone-causes.js，
// 接线在 src/hormone-shadow.js / src/hormone-feed.js，控制台块在 src/daughters-organs.js 的 causes）。
// 全是纯函数 + 临时目录 + 假时钟，不碰活的 QQ、DSH、配置、进程，也不读写真的 state/。
// 覆盖：① 老模型输出和改动前完全一致（lv2 开 / 关对比 + 跟改动前的备份模块对比）② 饱和 ③ 适应 ④ 睡眠债放大 ⑤ 缓冲
// ⑥ 时间常数（慢慢涨上去、按半衰期回落；姐姐压力攒得少）⑦ 每一笔都有原因记录 ⑧ 没有原因就没有偏移（含防施压：她自己发消息什么都不涨）
// ⑨ explainState 的人话 ⑩ 记录限量滚动（状态里 + 文件）⑪ 影子接线写的文件、feed 的 lv2Snapshot、坏文件不抛 ⑫ 控制台读得通。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHormoneShadow } from '../src/hormone-shadow.js';
import { createHormoneFeed } from '../src/hormone-feed.js';
import { LV2, PATHWAYS, VARS, createLv2State, lv2Breakdown, lv2Levels, peakMinOf, stepLv2, varsOf } from '../src/hormones-lv2.js';
import { explainState, sleepPhrase } from '../src/hormone-causes.js';
import { createOrgans } from '../src/daughters-organs.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hormones-lv2-'));
const raw = (st, v, t = st.t) => lv2Breakdown(st, v, t).raw;
const run = (st, now, events = []) => stepLv2(st, { now, events });
const recsOf = (r, p, v) => r.records.filter((x) => x.path === p && x.var === v);
const T0 = Date.parse('2026-10-30T07:00:00Z'); // 北京 15:00
const MONEY = /花费|花了|钱|费用|cost|price|money|token|元/i;

// ① 回归：老模型的输出（tick 返回的行、老日志、老状态文件）跟改动前一字不差
{
  const runSeq = (create, who, dir) => {
    let clock = Date.parse('2026-10-29T10:00:00Z');
    const sh = create({ who, stateDir: dir, clock: () => clock, interests: ['猫', '钢琴'] });
    const lines = [];

    for (let i = 0; i < 260; i += 1) {
      clock += 61e3;
      const at = clock;
      const ev = [
        ['msg_from_owner', { text: i % 3 ? '嗯' : '真棒，做得好' }], ['sent_to_owner', {}], ['group_msg', { text: '小鲸鱼你好烦', toMe: true }],
        ['mentioned', {}], ['novelty', { text: '猫猫弹钢琴', strength: 0.8 }], ['tool_fail', {}], ['msg_from_sister', { text: '陪陪我嘛' }],
        ['created', { kind: 'novel' }], ['tea', {}], ['comforted', { strength: 0.7, from: 'owner' }], ['mood', { negative: 0.4, positive: 0.2 }],
        ['weather', { text: '小雨' }], ['peeked', {}], ['hushed', {}],
      ][i % 14];

      if (i % 2 === 0) sh.record({ type: ev[0], ...ev[1], at });

      if (i === 120) sh.record({ type: 'sleep', at });

      if (i === 120) clock += 7 * HOUR;

      if (i === 121) sh.record({ type: 'wake', at });

      lines.push(sh.tick());
    }

    const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

    return { lines, state: read(`hormones-${who}.json`), log: read(`hormones-${who}.jsonl`) };
  };

  // 改动前的 hormone-shadow.js（备份）：把它的 './hormones.js' 指到真文件，放进临时目录里加载
  const bak = path.join(ROOT, 'src', 'hormone-shadow.js.bak-lv2-1031');
  let createOld = null;

  if (fs.existsSync(bak)) {
    const d = tmp();
    const f = path.join(d, 'hormone-shadow-prelv2.mjs');
    fs.writeFileSync(f, fs.readFileSync(bak, 'utf8').replace("from './hormones.js'", `from '${pathToFileURL(path.join(ROOT, 'src', 'hormones.js')).href}'`));
    createOld = (await import(pathToFileURL(f).href)).createHormoneShadow;
  }

  for (const who of ['fish', 'sister']) {
    const dOn = tmp();
    const dOff = tmp();
    const on = runSeq((o) => createHormoneShadow({ ...o, lv2: true }), who, dOn);
    const off = runSeq((o) => createHormoneShadow({ ...o, lv2: false }), who, dOff);
    assert.deepEqual(on.lines, off.lines, `${who}：tick 返回的老日志行，lv2 开关不影响`);
    assert.equal(on.state, off.state, `${who}：老状态文件一字不差`);
    assert.equal(on.log, off.log, `${who}：老日志文件一字不差`);
    assert.ok(fs.existsSync(path.join(dOn, `hormones-lv2-${who}.json`)) && !fs.existsSync(path.join(dOff, `hormones-lv2-${who}.json`)), 'lv2 只写自己的文件');

    if (createOld) {
      const dOld = tmp();
      const old = runSeq(createOld, who, dOld);
      // 2026-12-16 想念按人拆开：新加的那格（找三妹 / 找二姐）和它自己那路随机数是新东西，比之前先拿掉；原来那几样必须逐字一致
      const EXTRA = ['sanmeiPing', 'fishPing'];
      const strip = (ln) => {
        if (!ln) return ln;
        const x = structuredClone(ln);
        for (const k of ['p', 'why']) for (const b of EXTRA) delete x[k]?.[b];
        if (Array.isArray(x.would)) x.would = x.would.filter((b) => !EXTRA.includes(b));
        return x;
      };
      const stripState = (txt) => { const j = JSON.parse(txt); delete j.shadow?.rngX; for (const b of EXTRA) delete j.shadow?.virtual?.[b]; return JSON.stringify(j); };
      const stripLog = (txt) => txt.split('\n').filter(Boolean).map((l) => JSON.stringify(strip(JSON.parse(l)))).join('\n');
      assert.deepEqual(on.lines.map(strip), old.lines.map(strip), `${who}：跟改动前的模块逐行一致`);
      assert.equal(stripState(on.state), stripState(old.state), `${who}：老状态文件跟改动前一致`);
      assert.equal(stripLog(on.log), stripLog(old.log), `${who}：老日志跟改动前一致`);
      fs.rmSync(dOld, { recursive: true, force: true });
    }

    fs.rmSync(dOn, { recursive: true, force: true });
    fs.rmSync(dOff, { recursive: true, force: true });
  }

  ok(`回归：老模型的行 / 状态文件 / 日志跟 lv2 关着时一致${createOld ? '，也跟改动前的备份模块一致' : '（没有备份模块，只比了开关）'}`);
}

// ② 饱和：已经很高时再涨涨得慢；没有的降不下去
{
  const fresh = createLv2State({ now: T0 });
  const high = createLv2State({ now: T0, seed: { grievance: 0.8 } });
  const a = recsOf(run(fresh, T0, [{ type: 'scolded', strength: 1, from: 'group' }]), 'scold', 'grievance')[0];
  const b = recsOf(run(high, T0, [{ type: 'scolded', strength: 1, from: 'group' }]), 'scold', 'grievance')[0];
  const xa = Object.entries(a.f).reduce((p, [k, v]) => (k === 'sat' ? p : p * v), a.raw);
  assert.ok(Math.abs(a.f.sat - (1 - Math.exp(-xa)) / xa) < 1e-3 && a.f.sat > 0.95, `在基线上：一阶结合，量小时几乎不打折（${a.f.sat}）`);
  assert.ok(Math.abs(b.f.sat / a.f.sat - 0.2) < 0.01, `已经 0.8 了：饱和倍数是基线时的 (1−0.8)/(1−0) = 0.2（${b.f.sat}）`);
  assert.ok(Math.abs(b.amp / a.amp - 0.2) < 0.01, '这一笔按饱和倍数变小');
  const many = run(fresh, T0 + 10 * MIN, Array.from({ length: 30 }, (_, i) => ({ type: 'scolded', from: 'owner', at: T0 + i * 10e3 })));
  const top = Math.max(...Array.from({ length: 12 }, (_, i) => raw(run(many.state, T0 + (i + 1) * 10 * MIN).state, 'grievance')));
  assert.ok(top < 1, `连着 30 次被凶，委屈也碰不到 1（靠饱和，不靠上限）：最高 ${top.toFixed(3)}`);
  assert.deepEqual(lv2Levels(many.state).clamped, [], '安全网没有截到');
  const relief = run(fresh, T0, [{ type: 'comforted', strength: 1, from: 'owner' }]);
  assert.equal(recsOf(relief, 'comfort', 'grievance').length, 0, '本来不委屈，被哄也降不下去（没有这一笔）');
  ok('饱和：越高涨得越慢、连着来也碰不到顶；没有的降不下去');
}

// ③ 适应：同一通路反复来反应渐小，久不发生恢复
{
  let s = createLv2State({ now: T0, persona: 'fish' });
  const hab = [];

  for (let i = 0; i < 5; i += 1) {
    const r = run(s, T0 + i * MIN, [{ type: 'cold', from: 'owner' }]);
    hab.push(recsOf(r, 'cold', 'grievance')[0].f.habit);
    s = r.state;
  }

  assert.equal(hab[0], 1, '第一次不打折');

  for (let i = 1; i < hab.length; i += 1) assert.ok(hab[i] < hab[i - 1] && hab[i] > LV2.habit.floor, `一次比一次淡，但渐近不到底（${hab.join(', ')}）`);

  const later = run(s, T0 + 12 * HOUR, [{ type: 'cold', from: 'owner' }]);
  assert.ok(recsOf(later, 'cold', 'grievance')[0].f.habit > 0.95, '隔了 12 小时，反应恢复');
  const other = run(s, T0 + 5 * MIN, [{ type: 'tool_fail' }]);
  assert.equal(recsOf(other, 'fail', 'stress')[0].f.habit, 1, '别的通路不受影响');
  ok(`适应：同类连着来 ${hab.map((x) => x.toFixed(2)).join(' → ')}，12 小时后恢复，别的通路不受影响`);
}

// 作息：前 5 晚 00:30–08:30（北京），后 3 晚 03:00–08:30
const night = (dayIdx, onH) => {
  const midnightBj = Date.parse('2026-10-25T16:00:00Z') + dayIdx * DAY; // 北京 10-26 00:00
  return { sleep: midnightBj + onH * HOUR, wake: midnightBj + 8.5 * HOUR };
};
const restedLog = Array.from({ length: 8 }, (_, i) => night(i - 3, 0.5));
const lateState = () => {
  let s = createLv2State({ now: night(1, 0.5).wake, persona: 'fish', sleepLog: Array.from({ length: 5 }, (_, i) => night(i - 3, 0.5)) });

  for (let d = 2; d <= 4; d += 1) {
    const n = night(d, 3);
    s = run(s, n.sleep, [{ type: 'sleep', at: n.sleep }]).state;
    s = run(s, n.wake, [{ type: 'wake', at: n.wake }]).state;
  }

  return s;
};
const T_AFTER = night(4, 3).wake + 6.5 * HOUR; // 北京 10-30 15:00

// ④ 睡眠债：连着三晚睡得晚 → 欠了觉 → 负面的事更扎心
{
  const late = lateState();
  const rested = createLv2State({ now: night(4, 0.5).wake, persona: 'fish', sleepLog: restedLog });
  assert.ok(late.sleep.debtH > 6 && late.sleep.debtH < 7.5, `三晚各少睡 2.5 小时，欠约 7 小时（白天会淡一点）：${late.sleep.debtH.toFixed(2)}`);
  assert.equal(rested.sleep.debtH, 0);
  const debtRecs = late.records.filter((r) => r.kind === 'sleep');
  assert.equal(debtRecs.length, 3, '每晚醒来记一笔睡眠债');
  assert.ok(debtRecs.every((r) => r.needH === 8 && Math.abs(r.sleptH - 5.5) < 1e-6), '平时睡 8 小时、这几晚 5.5 小时');
  const ev = [{ type: 'scolded', strength: 1, from: 'group', at: T_AFTER }];
  const a = recsOf(run(late, T_AFTER, ev), 'scold', 'stress')[0];
  const b = recsOf(run(rested, T_AFTER, ev), 'scold', 'stress')[0];
  const d = 1 - Math.exp(-late.sleep.debtH * 2 ** (-(T_AFTER - late.t) / MIN / (5 * 1440)) / 6);
  assert.ok(Math.abs(a.f.sleepDebt - (1 + 0.6 * d)) < 0.01, `缺觉倍数 = 1 + 0.6·d（${a.f.sleepDebt}）`);
  assert.equal(b.f.sleepDebt, 1, '睡够了不放大');
  assert.ok(a.amp > b.amp * 1.25, `同样被凶，缺觉时压力冲得更高：${a.amp} vs ${b.amp}`);
  const pos = recsOf(run(late, T_AFTER, [{ type: 'tool_fail', at: T_AFTER }]), 'fail', 'stress')[0];
  assert.ok(pos.f.sleepDebt > 1, '出错（非社会的）也放大');
  assert.equal(sleepPhrase(late, T_AFTER), '连着三晚睡得晚');
  assert.equal(sleepPhrase(rested, T_AFTER), '');
  ok(`睡眠债：连着三晚晚睡欠 ${late.sleep.debtH.toFixed(1)} 小时，同样被凶压力 ×${a.f.sleepDebt}；说法「${sleepPhrase(late, T_AFTER)}」`);
}

// ⑤ 缓冲：刚被老大哄过，社会性的压力冲击小一些；心里踏实也缓冲一点
{
  const base = createLv2State({ now: T0, persona: 'fish' });
  const hugged = run(base, T0 + 10 * MIN, [{ type: 'comforted', strength: 1, from: 'owner', at: T0 }]).state;
  const ev = [{ type: 'scolded', strength: 1, from: 'group', at: T0 + 10 * MIN }];
  const a = recsOf(run(hugged, T0 + 10 * MIN, ev), 'scold', 'stress')[0];
  const b = recsOf(run(base, T0 + 10 * MIN, ev), 'scold', 'stress')[0];
  assert.ok(a.f.buffer < 0.65 && b.f.buffer === 1, `哄过：缓冲倍数 ${a.f.buffer}；没哄过 ${b.f.buffer}`);
  assert.ok(a.amp < b.amp * 0.7, '同样被凶，刚被哄过的压力冲得低');
  assert.equal(a.info.warmFrom, 'owner');
  const later = run(hugged, T0 + 5 * HOUR, [{ type: 'scolded', strength: 1, from: 'group', at: T0 + 5 * HOUR }]);
  assert.ok(recsOf(later, 'scold', 'stress')[0].f.buffer > 0.95, '余温 45 分钟半衰期，5 小时后基本没了');
  const fail = recsOf(run(hugged, T0 + 10 * MIN, [{ type: 'tool_fail', at: T0 + 10 * MIN }]), 'fail', 'stress')[0];
  assert.equal(fail.f.buffer, undefined, '工具出错不是社会性的，不走缓冲');
  const secure = createLv2State({ now: T0, seed: { security: 0.9 } });
  assert.ok(recsOf(run(secure, T0, ev), 'scold', 'stress')[0].f.buffer < 0.95, '心里踏实（被在乎高）也缓冲一点');
  ok(`缓冲：刚被哄过 ×${a.f.buffer}，5 小时后恢复；出错不走缓冲；被在乎高也缓冲`);
}

// ⑥ 时间常数：慢慢涨上去、按半衰期回落；姐姐压力每一笔冲得低、退得快
{
  const s = run(createLv2State({ now: T0 }), T0, [{ type: 'tool_fail', at: T0 }]);
  const r = recsOf(s, 'fail', 'stress')[0];
  const at = (m) => raw(s.state, 'stress', T0 + m * MIN) - LV2.base.stress;
  const tp = peakMinOf(LV2.channel.stress.rise, LV2.channel.stress.halfLife);
  assert.ok(tp >= 21 && tp <= 40, `压力约 ${tp.toFixed(1)} 分钟到峰（Dickerson & Kemeny 2004：21～40 分钟）`);
  assert.equal(r.peakAt, Math.round(T0 + tp * MIN), '记录里写了到峰时间');
  assert.ok(at(0) === 0 && at(5) < at(30) && Math.abs(at(tp) - r.amp) < 1e-4, '不是一步到位：刚出事时还是 0，到峰才是这一笔的量');
  assert.ok(Math.abs(at(tp + 120) / at(tp) - 0.5) < 0.06, '过了峰按半衰期 120 分钟回落（还有一点上升项的尾巴）');
  assert.ok(Math.abs(at((r.backAt - T0) / MIN) / r.amp - 0.1) < 0.02, 'backAt = 退到这一笔一成的时候');
  const al = run(createLv2State({ now: T0 }), T0, [{ type: 'mentioned', at: T0 }]);
  assert.ok(peakMinOf(LV2.channel.alert.rise, LV2.channel.alert.halfLife) < 3, '被叫到：警觉两三分钟内就到峰');
  assert.ok(raw(al.state, 'alert', T0 + 60 * MIN) < 0.05, '一小时后基本退了');
  const hush3 = (persona) => {
    let st = createLv2State({ now: T0, persona });

    for (let i = 0; i < 3; i += 1) st = run(st, T0 + i * 20 * MIN, [{ type: 'tool_fail', at: T0 + i * 20 * MIN }]).state;

    return Math.max(...Array.from({ length: 36 }, (_, i) => raw(run(st, T0 + i * 5 * MIN).state, 'stress')));
  };
  const peaks = { default: hush3('default'), sister: hush3('sister'), fish: hush3('fish') };
  assert.ok(peaks.sister < peaks.default * 0.92, `姐姐（本人要求「别攒得太狠」）一小时里三次出错攒得少：${peaks.sister.toFixed(3)} vs 默认 ${peaks.default.toFixed(3)}`);
  const sr = recsOf(run(createLv2State({ now: T0, persona: 'sister' }), T0, [{ type: 'tool_fail', at: T0 }]), 'fail', 'stress')[0];
  assert.equal(sr.f.persona, 0.85, '姐姐压力的性格倍数 0.85');
  ok(`时间常数：压力 ${tp.toFixed(0)} 分钟到峰、120 分钟半衰期；姐姐三连出错峰值 ${peaks.sister.toFixed(3)}，默认 ${peaks.default.toFixed(3)}，妹妹 ${peaks.fish.toFixed(3)}`);
}

// 一串乱七八糟的事件（给 ⑦ ⑧ ⑩ 用）
const mixed = (t0, n = 80) => {
  const types = [
    { type: 'msg_from_owner', text: '嗯' }, { type: 'msg_from_owner', text: '你真棒' }, { type: 'scolded', from: 'group' }, { type: 'cold', from: 'owner' },
    { type: 'comforted', from: 'owner' }, { type: 'novelty', strength: 0.9, interestMatch: 0.8 }, { type: 'tool_fail' }, { type: 'hushed' },
    { type: 'created', kind: 'novel' }, { type: 'tea' }, { type: 'praised', about: 'work', from: 'sister' }, { type: 'msg_from_sister', text: '陪陪我嘛' },
    { type: 'mood', negative: 0.5, positive: 0.1 }, { type: 'weather', text: '小雨' }, { type: 'mentioned' }, { type: 'sent_to_owner' }, { type: 'explored' },
    { type: 'interrupted' }, { type: 'misunderstood' }, { type: 'peeked' }, { type: 'napped' }, { type: 'moved' }, { type: 'read_good' }, { type: 'posted' },
  ];

  return Array.from({ length: n }, (_, i) => ({ ...types[(i * 7) % types.length], at: t0 + i * 3 * MIN }));
};

// ⑦ 每一笔变化都有原因记录：事件、通路、调节因子、变化前后、预计回落时间
{
  for (const persona of ['fish', 'sister']) {
    let s = createLv2State({ now: T0, persona, seed: { stress: 0.3 } });
    const r = run(s, T0 + 6 * HOUR, mixed(T0));
    s = r.state;
    const ids = new Set(s.records.map((x) => x.id));

    for (const c of s.causes) assert.ok(ids.has(c.id) && ids.has(c.rec), `${persona}：起作用的每个原因都有记录（${c.path} → ${c.var}）`);

    for (const x of r.records.filter((y) => y.kind === 'pulse')) {
      assert.ok(x.ev && x.path && PATHWAYS[x.path] && VARS.includes(x.var), '记了事件、通路、变量');
      assert.ok(Number.isFinite(x.before) && Number.isFinite(x.after) && Math.abs(x.after - x.before - x.amp) < 2e-4, '记了变化前后');
      assert.ok(x.f && Number.isFinite(x.f.sat) && Number.isFinite(x.f.persona) && x.backAt > x.at && x.peakAt >= x.at, '记了调节因子和到峰 / 回落时间');
      let prod = x.raw;

      for (const v of Object.values(x.f)) prod *= v;

      assert.ok(Math.abs(prod - x.amp) < 1e-3, `这一笔 = 原始量 × 各调节因子（${x.path} → ${x.var}）`);
    }

    assert.ok(r.records.filter((y) => y.kind === 'pulse').length > 60, '确实记了很多笔');
    assert.equal(lv2Levels(s).clamped.length, 0, `${persona}：一串事件下来安全网也没截到`);
  }

  ok('每一笔变化都有原因记录（事件、通路、调节因子相乘正好是这一笔、变化前后、到峰和回落时间）');
}

// ⑧ 没有原因就没有偏移
{
  let s = run(createLv2State({ now: T0, persona: 'fish' }), T0 + 9 * HOUR, mixed(T0)).state;

  for (const v of VARS) {
    const b = lv2Breakdown(s, v);
    const sum = b.parts.reduce((a, x) => a + x.contrib, 0);
    assert.ok(Math.abs(b.raw - b.base - sum) < 1e-12, `${v}：偏移 = 各原因贡献之和`);
  }

  const none = { ...structuredClone(s), causes: [] };
  const L0 = lv2Levels(none);

  for (const v of varsOf('fish')) assert.equal(L0[v], LV2.base[v], `${v}：把原因拿掉，就回到基线（不存别的状态）`);

  // 刚开始、什么都没发生：每一项都正好在基线；不认识的事件、发表情什么都不改
  const fresh = run(createLv2State({ now: T0 }), T0, [{ type: 'sticker_sent' }, { type: 'what_is_this' }, { type: 'repeated' }]);
  assert.deepEqual(fresh.records, [], '没有变化，就没有记录');

  for (const v of varsOf('default')) assert.equal(lv2Levels(fresh.state)[v], LV2.base[v]);

  // 防施压：她自己连发 5 条，什么都不涨（只记「在等回音」）
  const sent = run(createLv2State({ now: T0, persona: 'fish' }), T0 + 5 * MIN, Array.from({ length: 5 }, (_, i) => ({ type: 'sent_to_owner', at: T0 + i * MIN })));
  assert.deepEqual(sent.records, [], '她自己发消息不产生任何一笔');

  assert.ok(sent.state.causes.every((c) => c.type === 'tonic'), '五分钟里起作用的只有「醒着的时间」这类原因，没有一笔是她发消息带来的');
  assert.equal(lv2Levels(sent.state).longingOwner, LV2.base.longingOwner, '她自己发消息不让想念涨');

  // 等不到回音：等满两小时才挂上原因、开始往下沉；对方一开口就往回走
  const wait = run(sent.state, T0 + 8 * HOUR);
  const neg = wait.records.find((x) => x.path === 'neglect');
  assert.ok(neg && neg.at >= T0 + 2 * HOUR, '等了两小时才挂上「还没等到回音」这条原因');
  assert.ok(raw(wait.state, 'security') < LV2.base.security - 0.1, '等了 8 小时，被在乎往下沉');
  const back = run(wait.state, T0 + 11 * HOUR, [{ type: 'msg_from_owner', text: '在的', at: T0 + 8 * HOUR }]);
  assert.ok(raw(back.state, 'security') > raw(wait.state, 'security') + 0.05, '对方一开口，往回走');
  ok('没有原因就没有偏移：偏移正好是原因之和，拿掉原因回到基线，没事发生不记、不动；她自己发消息不涨任何量');
}

// ⑨ explainState 的人话
{
  const s0 = createLv2State({ now: T0 - 10 * MIN, persona: 'fish' });
  const s = run(s0, T0 + HOUR, [{ type: 'cold', from: 'owner', at: T0 }, { type: 'cold', from: 'owner', at: T0 + 20 * MIN }, { type: 'praised', from: 'owner', strength: 1, at: T0 + 30 * MIN }]).state;
  const e = explainState(s, s.t);
  const g = e.vars.find((v) => v.var === 'grievance');
  assert.ok(g, '委屈列出来了');
  assert.ok(g.causes.some((c) => c.text === '下午被冷落了两次' && c.n === 2), `两次被冷落并成一句：${JSON.stringify(g.causes)}`);
  assert.ok(g.line.startsWith('委屈偏'), g.line);
  const sec = e.vars.find((v) => v.var === 'security');
  assert.ok(!sec || !sec.causes.some((c) => /老大冷落|被老大/.test(c.text) && c.text.includes('冷落')), '负面的事不点名老大');
  assert.ok(JSON.stringify(e).includes('被老大夸'), '好事可以说是谁');
  const sum = g.causes.reduce((a, c) => a + c.contrib, 0);
  assert.ok(Math.abs(sum - g.offset) < 0.003, '列出的原因加起来就是偏移');

  const late = run(lateState(), T_AFTER + HOUR, [{ type: 'scolded', from: 'group', strength: 1, at: T_AFTER }]).state;
  const e2 = explainState(late, late.t, { maxVars: VARS.length });
  const st = e2.vars.find((v) => v.var === 'stress');
  assert.ok(st && st.causes.some((c) => c.text === '下午群里被凶了'), `群里的事说群里：${JSON.stringify(st?.causes)}`);
  assert.ok(st.amplifiers.some((a) => a.startsWith('连着三晚睡得晚')), `缺觉写成放大的原因：${st.amplifiers}`);
  assert.equal(e2.sleep.phrase, '连着三晚睡得晚');
  assert.ok(st.line.includes('连着三晚睡得晚，同样的事更往心里去'), st.line);
  const longing = e2.vars.find((v) => v.var === 'longingOwner');
  assert.ok(longing && /没跟老大说上话/.test(longing.line), `时间本身也是原因：${longing?.line}`);

  for (const ex of [e, e2]) {
    assert.ok(!MONEY.test(JSON.stringify(ex)), '原因文本里没有任何跟钱 / 花费有关的字');
    assert.ok(ex.recent.length > 0 && ex.recent.every((x) => x.text && x.label), '最近几笔都有人话');
  }

  const sis = explainState(run(createLv2State({ now: T0, persona: 'sister' }), T0 + HOUR, [{ type: 'msg_from_sister', text: '陪陪我嘛', at: T0 }]).state, T0 + HOUR, { sisterName: '妹妹' });
  assert.ok(JSON.stringify(sis).includes('妹妹撒娇'), '姐姐那边：妹妹撒娇');
  ok(`explainState 人话：「${g.line}」「${st.line}」`);
}

// ⑩ 记录限量滚动：状态里只留最近 maxRecords 条；文件超过上限改名成 .1.jsonl
{
  const r = stepLv2(createLv2State({ now: T0 }, { maxRecords: 25 }), { now: T0 + 6 * HOUR, events: mixed(T0, 60) }, { maxRecords: 25 });
  assert.equal(r.state.records.length, 25, '只留 25 条');
  assert.ok(r.state.records.every((x, i, a) => i === 0 || x.id === a[i - 1].id + 1), '留的是最近的、连号');
  assert.equal(r.state.records.at(-1).id, r.state.seq, '编号接着走');
  assert.equal(createLv2State({ now: T0 }).records.length <= LV2.maxRecords, true);

  const dir = tmp();
  let clock = T0;
  const sh = createHormoneShadow({ who: 'fish', stateDir: dir, clock: () => clock, causesMaxBytes: 3000, lv2MaxBytes: 2000 });

  for (let i = 0; i < 40; i += 1) {
    clock += 61e3;
    sh.record({ type: i % 2 ? 'cold' : 'tool_fail', from: 'owner', at: clock });
    sh.tick();
  }

  const causes = path.join(dir, 'hormone-causes-fish.jsonl');
  assert.ok(fs.existsSync(causes.replace(/\.jsonl$/, '.1.jsonl')), '原因记录文件滚动了');
  assert.ok(fs.statSync(causes).size < 3000 + 2000, '当前那份不超过上限太多（最多多一分钟的量）');
  assert.ok(fs.existsSync(path.join(dir, 'hormones-lv2-fish.1.jsonl')), 'lv2 每分钟日志也滚动');
  assert.ok(!fs.existsSync(path.join(dir, 'hormone-causes-fish.1.1.jsonl')), '只留一份旧的');
  fs.rmSync(dir, { recursive: true, force: true });
  ok('记录限量滚动：状态里留最近 N 条（连号），两个 jsonl 超过上限改名成 .1.jsonl、只留一份旧的');
}

// ⑪ 影子接线：同一事件喂给 lv2，写原因记录和 explain；feed 的 lv2Snapshot；坏文件不抛
{
  const dir = tmp();
  let clock = T0;
  const errors = [];
  const feed = createHormoneFeed({ who: 'sister', stateDir: dir, clock: () => clock, nerves: false, onError: (e) => errors.push(e) });
  feed.record({ type: 'msg_from_owner', text: '嗯', at: clock });
  feed.record({ type: 'cold', strength: 0.6, from: 'owner', via: 'self-mood', at: clock }); // 2026-11-27 冷落走她自己记的心情（关键词「嗯」不再算）
  feed.record({ type: 'tool_fail', at: clock });
  clock += 61e3;
  const line = feed.tick();
  assert.ok(line && line.lv, '老的那一行照常');
  const snap = feed.lv2Snapshot();
  assert.ok(snap && snap.state.persona === 'sister' && Number.isFinite(snap.levels.stress) && Array.isArray(snap.explain.vars), 'feed 的 lv2Snapshot');
  const j = JSON.parse(fs.readFileSync(path.join(dir, 'hormones-lv2-sister.json'), 'utf8'));
  assert.ok(j.explain && j.state && j.written > 0, 'lv2 状态文件带 explain（控制台读）');
  const rows = fs.readFileSync(path.join(dir, 'hormone-causes-sister.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  assert.ok(rows.some((x) => x.path === 'cold' && x.var === 'grievance' && x.f && x.bj), '原因记录一行一笔，带北京时间');
  assert.ok(rows.some((x) => x.path === 'fail' && x.var === 'stress'), '工具出错那一笔');
  assert.ok(rows.some((x) => x.path === 'seed') || rows.some((x) => x.kind === 'tonic'), '起点 / 时间本身的原因也记了');
  const lvRow = JSON.parse(fs.readFileSync(path.join(dir, 'hormones-lv2-sister.jsonl'), 'utf8').trim().split('\n').at(-1));
  assert.equal(lvRow.at, line.at, 'lv2 每分钟一行，跟老日志同一个 at（方便并排比）');
  // 重启：接着读
  clock += 61e3;
  const again = createHormoneShadow({ who: 'sister', stateDir: dir, clock: () => clock });
  assert.equal(again.lv2Snapshot().state.seq, j.state.seq, '重启接着读 lv2 状态');
  // 坏文件：lv2 重建，老的照常
  fs.writeFileSync(path.join(dir, 'hormones-lv2-sister.json'), '{坏了');
  const bad = createHormoneShadow({ who: 'sister', stateDir: dir, clock: () => clock, onError: (e) => errors.push(e) });
  bad.record({ type: 'tool_fail', at: clock });
  clock += 61e3;
  assert.ok(bad.tick(), '坏的 lv2 文件不影响老的那一行');
  assert.ok(bad.lv2Snapshot(), 'lv2 重建了');
  assert.deepEqual(errors, [], '没有报错');
  const off = createHormoneFeed({ who: 'fish', stateDir: tmp(), enabled: false });
  assert.equal(off.lv2Snapshot(), null, '激素关着时 lv2 也是 null');
  fs.rmSync(dir, { recursive: true, force: true });
  ok('影子接线：同一事件喂给 lv2，写 lv2 状态 / 每分钟水平 / 原因记录三个文件；feed.lv2Snapshot；重启接着读；坏文件重建不抛');
}

// ⑫ 控制台「为什么」块读得通
{
  const dir = tmp();
  let clock = T0;
  const sh = createHormoneShadow({ who: 'fish', stateDir: dir, clock: () => clock });
  sh.record({ type: 'cold', from: 'owner', at: clock });
  sh.record({ type: 'cold', from: 'owner', at: clock + 1000 });
  clock += 40 * MIN;
  sh.tick();
  const organs = createOrgans({ brains: {}, stateDirOf: () => dir, now: () => clock });
  const r = organs.causes.read('fish');
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 200));
  assert.ok(r.vars.length > 0 && r.vars.every((v) => v.label && v.line && Array.isArray(v.causes)), '列出偏了的几项和原因');
  assert.ok(r.recent.length > 0 && r.recent.some((x) => x.factors.length > 0 && /^\d\d:\d\d$/.test(x.backAt)), '最近几笔带调节因子和「约几点退回」');
  assert.equal(organs.causes.read('sister').missing, true, '没文件时说还没有数据');
  const html = fs.readFileSync(path.join(ROOT, 'public', 'daughters.html'), 'utf8');
  assert.ok(html.includes('causes: {title:') && html.includes('function renderCauses('), '页面登记了「为什么」块');
  fs.rmSync(dir, { recursive: true, force: true });
  ok('控制台「为什么」块：读 hormones-lv2-<谁>.json 的 explain，列原因和最近几笔');
}

console.log(`\n激素 lv2 + 原因记录：${passed} 组全部通过`);
