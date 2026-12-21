// 睡眠阶段与叫醒阈值（2026-10-31，影子器官；src/sleep-stages.js）。
// 全是纯函数 + 临时目录 + 假时钟，不碰活的 QQ、DSH、配置、进程，也不读写真的 state/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkGraph } from '../src/body-common.js';
import { createOrgans } from '../src/daughters-organs.js';
import * as ss from '../src/sleep-stages.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sleepstage-test-'));
const MIN = 60e3;
const HOUR = 3600e3;
/** 北京时间 date 日 h 点（h 可以超过 24 / 带小数）对应的真实毫秒。 */
const bj = (date, h) => Date.parse(`${date}T00:00:00Z`) + (h - 8) * HOUR;
const days = (n) => Array.from({ length: n }, (_, i) => new Date(Date.parse('2026-11-01T00:00:00Z') + i * 86_400e3).toISOString().slice(0, 10));
const sum = (a) => a.reduce((x, y) => x + y, 0);

// ① 时间线的形状：周期约 90 分钟，前半夜深睡多、后半夜 REM 多
{
  for (const who of ['fish', 'sister']) {
    const f = { N3: 0, REM: 0 };
    const s = { N3: 0, REM: 0 };
    const tot = { N1: 0, N2: 0, N3: 0, REM: 0, W: 0 };
    let cyc = 0;
    const N = 40;

    for (const d of days(N)) {
      const p = ss.planNight({ who, onsetMs: bj(d, 23.5), pressure0: 0.9 });
      const segs = p.segments;

      // 连续、不重叠、从 0 开始、盖满一整夜
      assert.equal(segs[0][1], 0, '从入睡那一刻开始');

      for (let i = 1; i < segs.length; i += 1) assert.ok(Math.abs(segs[i][1] - segs[i - 1][2]) < 0.11, `${who} ${d} 阶段首尾相接`);

      assert.ok(segs.at(-1)[2] >= ss.DEFAULTS.maxNightMin - 0.11, '盖满 14 小时上限');
      assert.ok(segs.every(([st, a, z]) => ss.STAGES.includes(st) && z > a), '阶段名合法、每段有长度');

      const sm = ss.summarizeNight(segs, 480);

      f.N3 += sm.firstHalf.N3 / N; f.REM += sm.firstHalf.REM / N;
      s.N3 += sm.secondHalf.N3 / N; s.REM += sm.secondHalf.REM / N;
      for (const k of Object.keys(tot)) tot[k] += sm.totals[k] / N;
      cyc += sm.cycles / N;

      // 每个周期（除了被截断的最后一个）长 70～120 分钟
      const table = ss.cycleTable(segs, 480);

      for (const c of table.slice(1, -1)) assert.ok(c.end - c.start > 65 && c.end - c.start < 125, `${who} ${d} 第 ${c.k} 个周期长 ${c.end - c.start}`);

      // 第一个周期的深睡比后面任何一个周期都多，或者至少不比最后一个少
      assert.ok(table[0].N3 >= table.at(-2).N3, `${who} ${d} 第一轮深睡不少于倒数第二轮`);
    }

    assert.ok(f.N3 > 2.5 * s.N3, `${who} 前半夜深睡 ${f.N3.toFixed(0)} 远多于后半夜 ${s.N3.toFixed(0)}`);
    assert.ok(s.REM > 1.8 * f.REM, `${who} 后半夜 REM ${s.REM.toFixed(0)} 远多于前半夜 ${f.REM.toFixed(0)}`);
    assert.ok(cyc >= 4.5 && cyc <= 6.5, `${who} 一夜 ${cyc.toFixed(1)} 个周期`);
    assert.ok(tot.N3 / 480 > 0.08 && tot.N3 / 480 < 0.26, `${who} 深睡占 ${(tot.N3 / 4.8).toFixed(0)}%`);
    assert.ok(tot.REM / 480 > 0.15 && tot.REM / 480 < 0.3, `${who} REM 占 ${(tot.REM / 4.8).toFixed(0)}%`);
    assert.ok(tot.N2 > tot.N3 && tot.N2 > tot.REM, `${who} N2 最多`);
    assert.ok(Math.abs(sum(Object.values(tot)) - 480) < 1, '各阶段加起来是整夜');
  }

  // 两人性格：小鲸鱼睡得浅（深睡少、短暂醒来多），姐姐睡得沉
  const avg = (who, pick) => sum(days(40).map((d) => pick(ss.summarizeNight(ss.planNight({ who, onsetMs: bj(d, 23.5), pressure0: 0.9 }).segments, 480)))) / 40;

  assert.ok(avg('sister', (x) => x.totals.N3) > avg('fish', (x) => x.totals.N3) * 1.2, '姐姐深睡比小鲸鱼多');
  assert.ok(avg('fish', (x) => x.totals.W) > avg('sister', (x) => x.totals.W) * 1.5, '小鲸鱼短暂醒来更多');

  // 白天小睡：很短、深睡少；凌晨 4 点才睡：REM 驱动高，REM 比 23:30 入睡的前半段多
  const nap = ss.summarizeNight(ss.planNight({ who: 'fish', onsetMs: bj('2026-11-02', 14), pressure0: 0.5 }).segments, 90);

  assert.ok(nap.totals.N3 < 14, `午睡深睡不多：${nap.totals.N3}`);
  ok('时间线形状：周期约 90 分钟、前半夜深睡多、后半夜 REM 多；各阶段占比合理；小鲸鱼浅、姐姐沉；午睡短');
}

// ② 可复现：同样的日期 + 入睡时刻 + 压力永远同一条；换日期 / 换人 / 换压力就变
{
  const a = ss.planNight({ who: 'fish', onsetMs: bj('2026-11-05', 23.5), pressure0: 0.9 });
  const b = ss.planNight({ who: 'fish', onsetMs: bj('2026-11-05', 23.5), pressure0: 0.9 });

  assert.deepEqual(a, b, '同样的输入同样的时间线');
  assert.notDeepEqual(a.segments, ss.planNight({ who: 'fish', onsetMs: bj('2026-11-06', 23.5), pressure0: 0.9 }).segments, '换一天不一样');
  assert.notDeepEqual(a.segments, ss.planNight({ who: 'sister', onsetMs: bj('2026-11-05', 23.5), pressure0: 0.9 }).segments, '换人不一样');
  assert.notDeepEqual(a.segments, ss.planNight({ who: 'fish', onsetMs: bj('2026-11-05', 23.5), pressure0: 0.5 }).segments, '压力不一样就不一样');
  assert.equal(ss.nightDateOf(bj('2026-11-06', 1)), '2026-11-05', '凌晨一点入睡算前一天晚上');
  assert.equal(ss.nightDateOf(bj('2026-11-05', 23.5)), '2026-11-05');
  assert.equal(ss.nightDateOf(bj('2026-11-05', 14)), '2026-11-05', '下午的小睡算当天');

  const rng1 = ss.makeRng(ss.hashSeed('x'));
  const rng2 = ss.makeRng(ss.hashSeed('x'));

  assert.deepEqual([rng1(), rng1(), rng1()], [rng2(), rng2(), rng2()]);
  assert.ok(Array.from({ length: 200 }, () => rng1()).every((v) => v >= 0 && v < 1));
  ok('可复现：同样的输入同一条时间线，换日期 / 换人 / 换压力会变，凌晨入睡算前一晚');
}

// ③ 褪黑素和睡眠压力（激素挂钩）
{
  const m = (h) => ss.melatoninAt(bj('2026-11-05', h));

  assert.ok(m(3.5) > 0.95, '后半夜到顶');
  assert.ok(m(12) < 0.1 && m(15) < 0.1, '白天几乎没有');
  assert.ok(m(21) < m(23) && m(23) < m(1) && m(1) < m(3), '入夜一路升');
  assert.ok(m(5) > m(7) && m(7) > m(9), '清晨降');
  assert.ok([...Array.from({ length: 48 }, (_, i) => m(i / 2))].every((v) => v >= 0 && v <= 1), '都在 0～1');
  assert.ok(ss.melatoninAt(bj('2026-11-05', 6), 'fish') > ss.melatoninAt(bj('2026-11-05', 6), 'sister'), '小鲸鱼的峰值晚半小时，清晨降得晚一点');
  assert.ok(ss.remDriveAt(bj('2026-11-05', 7.5)) > 0.99 && ss.remDriveAt(bj('2026-11-05', 19.5)) < 0.01, 'REM 驱动清晨最高');

  // 睡眠压力：入睡时 S0，睡着后指数回落，不会跌破 floor
  const S = (t) => ss.pressureAt(0.9, t, 'default');

  assert.ok(Math.abs(S(0) - 0.9) < 1e-9);
  assert.ok(S(120) < S(60) && S(60) < S(0) && S(600) >= ss.DEFAULTS.pressure.floor);
  assert.ok(Math.abs(S(240) - (0.05 + 0.85 * Math.exp(-1))) < 1e-9, '时间常数 240 分钟');

  // 压力越高，第一轮深睡越多（Borbély）；褪黑素低（白天）深睡比例低、入睡慢
  const n3 = (S0, h) => sum(days(30).map((d) => ss.summarizeNight(ss.planNight({ who: 'sister', onsetMs: bj(d, h), pressure0: S0 }).segments, 120).totals.N3)) / 30;

  assert.ok(n3(0.95, 23.5) > n3(0.45, 23.5) * 1.5, '醒得久（压力高）前两小时深睡多得多');
  assert.ok(n3(0.9, 23.5) > n3(0.9, 14) * 1.1, '同样的压力，夜里比白天深睡多（褪黑素）');

  const lat = (h) => sum(days(30).map((d) => ss.planNight({ who: 'sister', onsetMs: bj(d, h), pressure0: 0.9 }).latency)) / 30;

  assert.ok(lat(14) > lat(23.5) * 1.2, `白天入睡比夜里慢：${lat(14).toFixed(1)} vs ${lat(23.5).toFixed(1)}`);
  ok('褪黑素曲线（入夜升、后半夜顶、清晨降）；睡眠压力指数回落；压力高深睡多；褪黑素低入睡慢、深睡少');
}

// ④ 唤醒阈值：N1 低、REM 中低、N2 中、N3 高；压力越高越难叫醒；性格
{
  const base = { who: 'fish', onsetMs: bj('2026-11-05', 23.5), pressure0: 0.9 };
  const t = (stage, tMin = 60, plan = base) => ss.thresholdAt(stage, tMin, plan).thr;

  assert.ok(t('W') < t('N1') && t('N1') < t('REM') && t('REM') < t('N2') && t('N2') < t('N3'), '阈值顺序：醒 < N1 < REM < N2 < N3');
  assert.ok(t('N3') >= 1.9 * t('N2'), 'N3 要大得多的动静（约两倍）');
  assert.ok(t('N2', 30) > t('N2', 400), '睡了很久（压力回落）同一阶段更容易叫醒');
  assert.ok(t('N2', 60, { ...base, pressure0: 0.95 }) > t('N2', 60, { ...base, pressure0: 0.4 }), '睡眠压力高更难叫醒');
  assert.ok(t('N3', 60, { ...base, who: 'sister' }) > t('N3', 60, { ...base, who: 'fish' }) * 1.4, '姐姐比小鲸鱼难叫醒');
  assert.ok([5, 60, 200, 400, 700].every((x) => ss.thresholdAt('N3', x, base).thr > 0));
  ok('阈值：醒 < N1 < REM < N2 < N3；压力高更难叫醒；睡久了好叫；姐姐比小鲸鱼沉');
}

// ⑤ 刺激的来源和分量
{
  const cls = ss.classifySource;

  assert.equal(cls({ kind: 'private', fromOwner: true }), 'owner_private');
  assert.equal(cls({ kind: 'private', fromSister: true }), 'sibling');
  assert.equal(cls({ kind: 'private' }), 'friend_private');
  assert.equal(cls({ kind: 'group', fromOwner: true }), 'owner_group');
  assert.equal(cls({ kind: 'group', fromSister: true, house: true }), 'sibling', '小房子里的姐妹');
  assert.equal(cls({ kind: 'group', fromSister: true, house: false }), 'group_chat', '别的群里姐妹说话按群消息');
  assert.equal(cls({ kind: 'group', atMe: true }), 'group_at');
  assert.equal(cls({ kind: 'group', nameMention: true }), 'group_at');
  assert.equal(cls({ kind: 'group' }), 'group_chat');
  assert.equal(cls({ kind: 'poke', fromOwner: true, private: true }), 'poke_owner');
  assert.equal(cls({ kind: 'poke', fromOwner: false }), 'poke_other');
  assert.equal(cls({}), 'group_chat', '什么都不给当群里闲聊（最弱的）');

  const w = (src) => ss.strengthOf(src, {});

  assert.ok(w('owner_private') > w('poke_owner') && w('poke_owner') > w('sibling') && w('sibling') > w('owner_group') && w('owner_group') > w('friend_private'));
  assert.ok(w('friend_private') > w('group_at') && w('group_at') > w('poke_other') && w('poke_other') > w('group_chat'), '老大私聊高 > 姐妹 / 小房子中 > 群里被 @ 偏低 > 群里闲聊很低');
  assert.ok(w('group_chat') <= 0.05);

  // 叫名字 / 醒醒 / 急 更高
  const f = ss.textFlags('小鲸鱼醒醒，有急事', ['小鲸鱼']);

  assert.deepEqual(f, { name: true, summon: true, urgent: true });
  assert.ok(ss.strengthOf('owner_private', f) > 1.2, '老大 + 叫名字 + 醒醒 + 急 远超任何阈值');
  assert.ok(ss.strengthOf('owner_private', { summon: true }) > w('owner_private'));
  assert.equal(ss.strengthOf('group_at', { urgent: true }), w('group_at'), '群里 @ 的人说急不加分（不是老大 / 姐妹）');

  // 字眼：否定的急不算；不留原文
  for (const calm of ['不急，慢慢来', '别急啊', '没那么着急', '你不着急就先睡', '今天天气不错']) assert.equal(ss.textFlags(calm, []).urgent, false, `「${calm}」不是急事`);
  for (const urgent of ['急！快起来', '出事了', '救命', '紧急情况', '这事特别急']) assert.equal(ss.textFlags(urgent, []).urgent, true, `「${urgent}」是急事`);

  assert.equal(ss.textFlags('在吗', []).summon, true);
  assert.equal(ss.textFlags('hello', ['x']).name, false, '太短的名字不算');
  assert.equal(ss.textFlags('', null).name, false);
  assert.deepEqual(Object.keys(ss.textFlags('随便说点什么', [])).sort(), ['name', 'summon', 'urgent'], '只返回三个标志，没有原文');
  ok('来源分类、分量表（老大私聊高 > 姐妹 > 群里被 @ > 群里闲聊）、叫名字 / 醒醒 / 急加分、否定的急不算、不留原文');
}

// ⑥ 叠加、必醒、阈值判断（用手工时间线，不靠随机）
{
  const mk = (who) => ({
    who, onsetMs: bj('2026-11-05', 23.5), pressure0: 0.9, seed: 'fixed',
    // 0-10 N1，10-50 N3，50-70 REM，70-110 N2，110-130 N3，130-140 W
    segments: [['N1', 0, 10, 0], ['N3', 10, 50, 0], ['REM', 50, 70, 0], ['N2', 70, 110, 0], ['N3', 110, 130, 1], ['W', 130, 140, 1]],
  });
  const judge = (plan, tMin, input, history = []) => ss.judgeStimulus({ plan, tMin, input, history });
  const owner = { kind: 'private', fromOwner: true, text: '醒醒' };
  const fish = mk('fish');
  const sister = mk('sister');

  // 2026-11-02 老大定（转真）：同一声叫醒，N1 / REM 能叫醒；N3 光叫不醒，要有肢体接触（小鲸鱼和姐姐都是）
  assert.equal(judge(fish, 5, owner).verdict.wake, true, 'N1 一叫就醒');
  assert.equal(judge(fish, 60, owner).verdict.stage, 'REM');
  assert.equal(judge(fish, 60, owner).verdict.wake, true, '小鲸鱼 REM 中叫得醒');
  assert.equal(judge(fish, 30, owner).verdict.wake, false, 'N3 里叫一声叫不醒');
  assert.equal(judge(sister, 30, owner).verdict.wake, false);
  assert.equal(judge(sister, 135, owner).verdict.wake, true, '短暂醒来的空档');

  // 深睡：连叫几声也不醒（分量够了也只是 deep-needs-touch），推一推 / 摇一摇才醒
  let hist = [];
  const seq = [];

  for (let i = 0; i < 3; i += 1) {
    const r = judge(fish, 30 + i * 0.3, { kind: 'private', fromOwner: true, text: '小鲸鱼，醒醒' }, hist);

    hist = [...hist, r.entry];
    seq.push(r.verdict);
  }

  assert.ok(seq[1].A > seq[0].A, '第二声比第一声叠加得多');
  assert.ok(seq.every((v) => v.wake === false), '深睡里连叫三声也不醒');
  assert.equal(seq[2].why, 'deep-needs-touch', '分量够了，但深睡要肢体接触');
  const shake = judge(fish, 31, { kind: 'touch', strength: 1 }, hist).verdict;

  assert.equal(shake.wake, true, '叫过几声，再摇一摇就醒了');
  assert.equal(shake.src, 'touch');
  assert.equal(judge(fish, 30, { kind: 'touch', strength: 0.03 }).verdict.wake, false, '掖被子那么轻，深睡里不会醒');
  const pokeOwner = judge(sister, 30, { kind: 'poke', fromOwner: true }, []).entry;
  const callAfterPoke = judge(sister, 30.2, { kind: 'group', fromOwner: true, text: '姐姐醒醒', names: ['姐姐'] }, [pokeOwner]).verdict;

  assert.equal(callAfterPoke.why === 'deep-needs-touch', false, '老大拍过一拍（算肢体接触），再叫就不卡在「要接触」上');

  // 间隔久了不叠加：第一声过了 15 分钟再来一声，当第一声
  const old = judge(fish, 30, owner).entry;
  const later = judge(fish, 45, owner, [old]).verdict;

  assert.ok(later.A < old.s * 1.1 + 0.01, '15 分钟前的那一声早就衰减没了');

  // 老大说急事必醒（N3 也是）；别人说急事不必醒
  const urgent = judge(sister, 30, { kind: 'private', fromOwner: true, text: '出事了，快醒醒' }).verdict;

  assert.equal(urgent.wake, true);
  assert.equal(urgent.why, 'must-urgent');
  assert.equal(judge(sister, 30, { kind: 'private', text: '出事了，快醒醒' }).verdict.wake, false, '别人私聊说急事不必醒');
  // 2026-11-03：别的群里光说「急」多半是跟群友说的，得叫她名字或 @ 她；小房子里说就算
  assert.equal(judge(sister, 30, { kind: 'group', fromOwner: true, text: '急' }).verdict.why, 'not-a-call', '老大在别的群里光说急不算叫她');
  assert.equal(judge(sister, 30, { kind: 'group', fromOwner: true, text: '姐姐，急', names: ['姐姐'] }).verdict.why, 'must-urgent', '老大在群里叫她说急事必醒');
  assert.equal(judge(sister, 30, { kind: 'group', fromOwner: true, house: true, text: '急' }).verdict.why, 'must-urgent', '老大在小房子里说急事必醒');

  // 2026-11-03 老大：「在群里和群友聊天说到了『姐姐』和『Claude』姐姐就醒了，我并没有专门叫她」——聊到她不算叫
  const names = ['姐姐', 'Claude', '宝宝'];
  const flagOf = (t) => ss.textFlags(t, names).name;

  for (const t of ['密码的，拿6.1干的活儿干完让Claude去修，直接用掉我一半的5小时额度', '姐姐还在睡吗', '噢原来是宝宝去睡了', '我去问问Claude', '都交给姐姐了']) assert.equal(flagOf(t), false, `聊到不算叫：${t}`);
  for (const t of ['姐姐，起来了', '姐姐！', '@Claude 看一下', '早啊姐姐', '醒醒宝宝', '宝宝醒醒', 'claude~', '姐姐']) assert.equal(flagOf(t), true, `叫的用法算：${t}`);
  assert.equal(judge(sister, 30, { kind: 'group', fromOwner: true, text: '让Claude去修', names }).verdict.why, 'not-a-call', '群里聊到 Claude 不叫醒');
  assert.equal(judge(sister, 30, { kind: 'group', fromOwner: true, text: '醒醒，上班了', names }).verdict.why, 'not-a-call', '别的群里对群友说醒醒不算');
  assert.equal(judge(sister, 30, { kind: 'group', fromOwner: true, atMe: true, text: '看这个', names }).verdict.why === 'not-a-call', false, '@ 她 / 回复她算叫');
  assert.equal(judge(sister, 30, { kind: 'private', fromOwner: true, text: '不急，你睡吧' }).verdict.wake, false, '「不急」不是急事');

  // 叫醒词要筛：自言自语「睡着了吗」不算叫，浅睡里也不醒、不叠分量
  const selfTalk = judge(fish, 5, { kind: 'private', fromOwner: true, text: '睡着了吗' }).verdict;

  assert.equal(selfTalk.wake, false, '「睡着了吗」不算叫');
  assert.equal(selfTalk.why, 'not-a-call');
  assert.equal(selfTalk.A, 0, '不算叫的话不叠分量');
  assert.equal(judge(fish, 5, { kind: 'group', fromOwner: true, text: '小鲸鱼起床啦', names: ['小鲸鱼'] }).verdict.wake, true, '老大在别的群叫她名字也算');
  assert.equal(judge(fish, 75, { kind: 'group', fromSister: true, house: true, text: '妹妹醒醒', names: ['妹妹'] }).verdict.wake, true, '姐姐在小房子叫，浅睡里醒');

  // 只有老大和姐妹能叫醒：别人怎么叫都不醒（浅睡里也是）
  assert.equal(judge(fish, 5, { kind: 'private', text: '小鲸鱼醒醒', names: ['小鲸鱼'] }).verdict.why, 'not-waker', '别人私聊叫不醒');
  assert.equal(judge(fish, 5, { kind: 'group', atMe: true, text: '在吗' }).verdict.wake, false, '群友 @ 她，N1 里也叫不醒');
  assert.equal(judge(fish, 5, { kind: 'poke' }).verdict.wake, false, '别人拍一拍叫不醒');

  // 群里闲聊再多也叠不到叫醒
  let gh = [];
  let woke = 0;

  for (let i = 0; i < 2000; i += 1) {
    const r = judge(fish, 12 + i * 0.01, { kind: 'group', text: '哈哈' }, gh);

    gh = [...gh, r.entry].slice(-80);
    if (r.verdict.wake) woke += 1;
  }

  assert.equal(woke, 0, '两千条群闲聊叫不醒 N3 里的她');
  assert.ok(judge(fish, 30, { kind: 'group', text: '哈哈' }, gh).verdict.A <= ss.SOURCES.group_chat.cap + 1e-9, '群闲聊的叠加有上限');

  // 结果：醒在哪个阶段、睡眠惯性、记不记得梦
  const n3w = ss.wakeStateAt('N3', 30, sister);
  const n2w = ss.wakeStateAt('N2', 30, sister);
  const n1w = ss.wakeStateAt('N1', 5, sister);
  const remw = ss.wakeStateAt('REM', 60, sister);

  assert.ok(n3w.inertia.level > n2w.inertia.level && n2w.inertia.level > n1w.inertia.level, '深睡被叫醒最迷糊');
  assert.ok(n3w.inertia.minutes >= 10 && n3w.inertia.minutes <= ss.DEFAULTS.inertia.maxMin);
  assert.ok(remw.recall > 0.7 && remw.recall > n3w.recall * 3, 'REM 醒来多半记得梦');

  const v = judge(sister, 60, owner).verdict;

  assert.equal(v.wake, true);
  assert.equal(v.stage, 'REM');
  assert.equal(typeof v.wakeState.remembers, 'boolean');
  assert.deepEqual(judge(sister, 60, owner).verdict.wakeState, v.wakeState, '记不记得梦也可复现');
  assert.equal(judge(fish, 30, owner).verdict.wakeState, null, '没醒就没有醒来状态');

  // 不改传进来的东西
  const frozen = Object.freeze([Object.freeze({ t: 20, cls: 'owner_private', s: 0.55 })]);

  assert.doesNotThrow(() => judge(fish, 30, owner, frozen));
  ok('叠加（连叫几声）、群闲聊 / @ 有上限、急事和连叫三声必醒、「不急」不算、醒在哪个阶段 / 睡眠惯性 / 记梦');
}

// ⑦ 「没人理的话要等多久才醒」（老大私聊被延迟）
{
  const plan = {
    who: 'sister', onsetMs: bj('2026-11-05', 23.5), pressure0: 0.9, seed: 'd',
    segments: [['N1', 0, 10, 0], ['N3', 10, 60, 0], ['N2', 60, 90, 0], ['REM', 90, 110, 0], ['N2', 110, 200, 1]],
  };
  const s = ss.SOURCES.owner_private.w;
  const d = ss.nextWakeableMin(plan, 20, s);

  assert.ok(d > 30, `在 N3 里要等很久：${d}`);
  assert.ok(['REM', 'W', 'N1'].includes(ss.stageAt(plan.segments, 20 + d).stage), `等到碰上浅睡的阶段：${ss.stageAt(plan.segments, 20 + d).stage}`);
  assert.equal(ss.nextWakeableMin(plan, 20, 5), 1, '分量很大的下一分钟就醒');
  assert.equal(ss.nextWakeableMin(plan, 20, 0.001), null, '分量小到一直不够 = 睡到天亮都不会醒');

  // 跟逐分钟暴力算的一致
  let brute = null;

  for (let m = 1; m < 2000; m += 1) {
    const t = 20 + m;

    if (t > ss.DEFAULTS.maxNightMin) break;

    if (s >= ss.thresholdAt(ss.stageAt(plan.segments, t).stage, t, plan).thr) { brute = m; break; }
  }

  assert.equal(d, brute);

  const j = ss.judgeStimulus({ plan: { ...plan }, tMin: 20, input: { kind: 'private', fromOwner: true, text: '在吗' } }).verdict;

  assert.equal(j.wake, false);
  // 2026-11-02：光叫的话深睡里怎么都不醒，延迟算到她睡浅、分量够的那一分钟
  assert.equal(j.delayMin, ss.nextWakeableMin(plan, 20, ss.strengthOf('owner_private', { summon: true }), undefined, { deepNeedsTouch: true }), '判断里带着延迟');
  assert.ok(ss.stageAt(plan.segments, 20 + j.delayMin).stage !== 'N3', '光叫的话要等到不在深睡');
  assert.equal(ss.judgeStimulus({ plan, tMin: 20, input: { kind: 'group', text: 'x' } }).verdict.delayMin, null, '群闲聊不算延迟（不追踪）');
  ok('老大私聊被延迟：没人理时要等到什么时候才碰上浅睡，跟暴力逐分钟算一致；分量太小 = 睡到天亮');
}

// ⑧ 记录器：假时钟 + 临时目录
const SKEW = 3 * HOUR;
const REAL0 = bj('2026-11-05', 23.5);
const T0 = REAL0 + SKEW;
const SECRET = 'SECRET-TEXT-ZZZ 号码 1234567890123';

function mkShadow(dir, extra = {}) {
  const ctl = { asleep: false, since: 0, clock: T0, hp: 0.9, boom: false };
  const shadow = ss.createSleepShadow({ endGraceMs: 0,
    who: 'fish', stateDir: dir, skewMs: () => SKEW, clock: () => ctl.clock,
    getHormones: () => { if (ctl.boom) throw new Error('boom'); return { hormones: { h: { sleepPressure: ctl.hp } } }; },
    isAsleep: () => ctl.asleep, sleepSince: () => ctl.since, ...extra,
  });

  return { shadow, ctl };
}

{
  const dir = tmp();
  const { shadow, ctl } = mkShadow(dir);
  const owner = { kind: 'private', fromOwner: true, text: SECRET, names: ['小鲸鱼'] };

  assert.equal(shadow.stimulus({ ...owner }), null, '醒着时不算');
  assert.doesNotThrow(() => shadow.tick(), '醒着 tick 不抛');
  assert.equal(shadow.snapshot().now.asleep, false);
  assert.ok(shadow.snapshot().now.melatonin >= 0 && shadow.snapshot().now.pressure >= 0, '醒着也有褪黑素和睡眠压力');

  // 睡下
  ctl.asleep = true; ctl.since = T0; ctl.clock = T0;
  shadow.tick();

  let snap = shadow.snapshot();

  assert.equal(snap.now.asleep, true);
  assert.equal(snap.now.stage, 'N1', '刚睡下先是 N1');
  assert.equal(snap.night.source, 'hormone', '睡眠压力取激素的');
  assert.ok(Math.abs(snap.night.pressure0 - 0.9) < 0.01);
  assert.ok(snap.night.id.startsWith('2026-11-05@'));
  assert.ok(fs.existsSync(path.join(dir, 'sleep-stages-fish.json')), '快照落盘');

  // 群闲聊 + 老大私聊（实际叫醒了）
  const at = (min) => T0 + min * MIN;
  const g1 = shadow.stimulus({ kind: 'group', text: SECRET, actualWake: false, now: at(30) });

  assert.equal(g1.src, 'group_chat');
  assert.equal(g1.wake, false);
  assert.equal(g1.actual, false);
  assert.equal(g1.agree, true, '按阶段不醒 = 实际没醒，一致');

  const p1 = shadow.stimulus({ kind: 'poke', fromOwner: true, private: true, now: at(31) });

  assert.equal(p1.actual, null, '没给 actualWake 就是不详');
  assert.equal(p1.agree, null);

  const o1 = shadow.stimulus({ ...owner, actualWake: true, now: at(40) });

  assert.equal(o1.actual, true);
  assert.equal(typeof o1.wake, 'boolean');
  assert.equal(o1.agree, o1.wake, '一致与否 = 按阶段的判断是不是跟实际叫醒一样');
  assert.equal(shadow.stimulus({ ...owner, now: at(41) }), null, '已经实际叫醒了，这一晚后面的不算');

  // 日志：每条一行、没有原文没有号码
  const raw = fs.readFileSync(path.join(dir, 'sleep-stages-fish.jsonl'), 'utf8');
  const rows = raw.trim().split('\n').map((l) => JSON.parse(l));

  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.k === 'stim' && r.who === 'fish' && r.bj && r.at && r.night), '每行有类型 / 谁 / 时间 / 哪一晚');
  assert.ok(!raw.includes('SECRET') && !raw.includes('1234567890123') && !raw.includes('号码'), '日志里没有原文、没有号码');
  assert.deepEqual(Object.keys(rows[2]).sort(), ['A', 'M', 'S', 'actual', 'agree', 'at', 'bj', 'cycle', 'day', 'delay', 'flags', 'hp', 'inertia', 'k', 'night', 'recall', 'remembers', 'src', 'stage', 's', 't', 'thr', 'who', 'why', 'would'].sort(), '日志字段稳定');
  assert.equal(rows[2].hp, 0.9, '同时记下激素那边的睡眠压力，校准时对');

  // 醒了：收一晚，记总结
  ctl.asleep = false; ctl.clock = at(45);
  shadow.tick();

  const all = fs.readFileSync(path.join(dir, 'sleep-stages-fish.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const nightRow = all.at(-1);

  assert.equal(nightRow.k, 'night');
  assert.equal(nightRow.reason, 'called:owner_private', '这一晚是被老大私聊叫醒的');
  assert.equal(nightRow.stim, 3);
  assert.equal(nightRow.actual, 1);
  assert.ok(Math.abs(nightRow.sleptMin - 45) < 0.2);
  assert.ok(nightRow.totals.N1 > 0 && nightRow.totals.N2 > 0);

  snap = shadow.snapshot();
  assert.equal(snap.now.asleep, false);
  assert.equal(snap.night, null);
  assert.equal(snap.lastNight.reason, 'called:owner_private');

  const st = Object.fromEntries(snap.stats.map((r) => [r.src, r]));

  assert.equal(st.group_chat.n, 1);
  assert.equal(st.owner_private.n, 1);
  assert.equal(st.owner_private.actual, 1);
  assert.equal(st.poke_owner.known, 0, '不详的不进「一致」统计');
  assert.ok(snap.recent.length === 3 && snap.recent.every((r) => !('text' in r)));

  // 第二晚：自己醒（没人叫）、没有激素时按醒了多久估
  const { shadow: s2, ctl: c2 } = mkShadow(tmp(), { getHormones: null });

  c2.asleep = true; c2.since = T0; c2.clock = T0;
  s2.tick();
  assert.equal(s2.snapshot().night.source, 'default', '没激素也没醒来时间：默认值');
  c2.asleep = false; c2.clock = T0 + 5 * HOUR; s2.tick();
  c2.asleep = true; c2.since = T0 + 20 * HOUR; c2.clock = c2.since; s2.tick();
  assert.equal(s2.snapshot().night.source, 'awake-hours', '知道上次醒来时间就按醒了多久估');
  assert.ok(s2.snapshot().night.pressure0 > 0.8, `醒了 15 小时的压力：${s2.snapshot().night.pressure0}`);
  assert.equal(s2.snapshot().lastNight.reason, 'self', '没人叫自己醒的');
  ok('记录器：睡下开一晚、醒着不算、日志每条一行且无原文无号码、实际叫醒后这一晚收尾并记总结、一致统计、没激素时按醒了多久估');
}

// ⑨ 记录器：重启接着算、换天轮转、保留 30 天、开关、出错不抛
{
  const dir = tmp();
  const a = mkShadow(dir);

  a.ctl.asleep = true; a.ctl.since = T0; a.ctl.clock = T0;
  a.shadow.tick();
  a.shadow.stimulus({ kind: 'group', text: 'x', actualWake: false, now: T0 + 10 * MIN });

  const id = a.shadow.snapshot().night.id;
  const segs = JSON.stringify(a.shadow.snapshot().night.segments);

  // 重启（新实例同一个目录）：这一晚接着算，时间线不变，计数还在
  const b = mkShadow(dir);

  b.ctl.asleep = true; b.ctl.since = T0; b.ctl.clock = T0 + 20 * MIN;
  b.shadow.tick();
  assert.equal(b.shadow.snapshot().night.id, id);
  assert.equal(JSON.stringify(b.shadow.snapshot().night.segments), segs, '时间线不重算');
  assert.equal(b.shadow.snapshot().night.counts.n, 1);
  b.shadow.stimulus({ kind: 'group', text: 'x', now: T0 + 25 * MIN });
  assert.equal(b.shadow.snapshot().night.counts.n, 2);

  // 在老的目录里放几个旧日志，换天后应该轮转、超过 30 天的被删
  fs.writeFileSync(path.join(dir, 'sleep-stages-fish.2026-09-01.jsonl'), '{}\n');
  fs.writeFileSync(path.join(dir, 'sleep-stages-fish.2026-10-20.jsonl'), '{}\n');

  b.ctl.asleep = false; b.ctl.clock = T0 + 30 * MIN; b.shadow.tick();
  b.ctl.asleep = true; b.ctl.since = T0 + 26 * HOUR; b.ctl.clock = b.ctl.since; b.shadow.tick();
  b.shadow.stimulus({ kind: 'group', text: 'x', now: b.ctl.clock + 5 * MIN });

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();

  assert.ok(files.includes('sleep-stages-fish.2026-11-05.jsonl'), `换天后把前一天改名：${files}`);
  assert.ok(files.includes('sleep-stages-fish.jsonl'));
  assert.ok(!files.includes('sleep-stages-fish.2026-09-01.jsonl'), '超过 30 天的删掉');
  assert.ok(files.includes('sleep-stages-fish.2026-10-20.jsonl'), '30 天以内的留着');

  // 单个文件超过上限另起一份
  const small = mkShadow(tmp(), { maxBytes: 600 });

  small.ctl.asleep = true; small.ctl.since = T0; small.ctl.clock = T0; small.shadow.tick();
  for (let i = 0; i < 8; i += 1) small.shadow.stimulus({ kind: 'group', text: 'x', now: T0 + (5 + i) * MIN });
  assert.ok(fs.readdirSync(path.dirname(small.shadow.logFile)).filter((f) => /^sleep-stages-fish\.\d{4}-\d{2}-\d{2}(\.\d+)?\.jsonl$/.test(f)).length >= 1, '超过上限就轮转');

  // 开关
  const off = mkShadow(tmp(), { enabled: false });

  off.ctl.asleep = true; off.ctl.since = T0;
  assert.equal(off.shadow.stimulus({ kind: 'private', fromOwner: true, text: 'x' }), null);
  assert.equal(off.shadow.tick(), null);
  assert.ok(!fs.existsSync(off.shadow.stateFile), '关着不写文件');
  assert.equal(off.shadow.setEnabled(true), true);

  // 出错不抛：激素读取抛错、isAsleep 抛错、乱七八糟的输入
  const errs = [];
  const bad = mkShadow(tmp(), { onError: (e) => errs.push(e) });

  bad.ctl.asleep = true; bad.ctl.since = T0; bad.ctl.clock = T0; bad.ctl.boom = true;
  assert.doesNotThrow(() => bad.shadow.tick());
  assert.ok(bad.shadow.snapshot().night, '激素读不出来也照样开一晚');
  assert.doesNotThrow(() => { for (const x of [undefined, null, {}, { kind: 5 }, { text: { a: 1 }, names: 'x' }, { now: 'abc' }]) bad.shadow.stimulus(x); });
  const throwing = ss.createSleepShadow({ endGraceMs: 0, who: 'sister', stateDir: tmp(), isAsleep: () => { throw new Error('x'); }, clock: () => T0 });

  assert.doesNotThrow(() => { throwing.tick(); throwing.stimulus({ kind: 'private' }); });
  assert.throws(() => ss.createSleepShadow({ endGraceMs: 0, who: 'nobody', stateDir: tmp() }), /fish 或 sister/);
  assert.equal(ss.startSleepStages({ who: 'nobody', stateDir: tmp() }), null, 'startSleepStages 出错返回 null');

  const started = ss.startSleepStages({ who: 'sister', stateDir: tmp(), isAsleep: () => false });

  assert.equal(typeof started.stop, 'function');
  started.stop();
  ok('记录器：重启接着算、换天轮转、30 天保留、超大小轮转、开关、各种出错和乱输入都不抛');
}

// ⑩ 2026-11-02 老大定：叫醒从影子转真。源码断言：先 judge 再真叫醒、再带 actualWake 记账；有开关退回老规则；说话 / 拍一拍 / 触碰三处都接上
{
  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  const sister = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  const code = (s) => s.split('\n').filter((l) => !/^\s*\/\//.test(l));

  for (const [name, src, live, wakeFn] of [['bridge.js', bridge, 'sleepWakeLiveV2', 'wakeBySleepStageV2'], ['sister.mjs', sister, 'sleepWakeLive', 'wakeBySleepStage']]) {
    const c = code(src).join('\n');
    const judges = (c.match(/sleepStages\??\.judge\(stim\)/g) || []).length;
    const stims = (c.match(/sleepStages\??\.stimulus\(\{ \.\.\.stim, actualWake: woke \}\)/g) || []).length;

    assert.equal(judges, 3, `${name}：说话、拍一拍、触碰三处先判断`);
    assert.equal(stims, 3, `${name}：三处都带着实际叫醒了没记账`);
    assert.ok(c.includes(`cfg.sleepStages?.live !== false`), `${name}：有 live 开关`);
    assert.ok(c.includes(`if (live && woke) ${wakeFn}(`), `${name}：判了醒才真叫醒`);
    assert.ok(c.includes('pendingWakeTouches(') && c.includes('noteWakeResult('), `${name}：触碰叫醒接上了（判完写回结果）`);
    assert.ok(c.includes(`const ${live} = () => cfg.sleepStages?.enabled !== false && cfg.sleepStages?.live !== false`));
  }

  // live 关着时退回老规则：只有老大私聊叫醒
  assert.ok(bridge.includes("const woke = live ? verdict?.wake === true : kind === 'private' && isOwner;"));
  assert.ok(bridge.includes("if (sleepWakeLiveV2() || !(kind === 'private' && fromOwnerHere)) {"));
  assert.ok(bridge.includes("exitSleep('主人私聊来找她');"));
  assert.ok(sister.includes("const woke = live ? verdict?.wake === true : !gid && isOwner;"));
  assert.ok(sister.includes("if (asleep() && from === ownerId && !sleepWakeLive()) {"));
  assert.ok(sister.includes('if (asleep()) { chatLog(peerName(peer)')); // 12-16 三个人：按 peerName 记

  // 不往她们的提示里加东西：提示相关的几处没有 sleepStages / 睡眠阶段
  for (const re of [/const sleepLine = sleepState\.sleeping[\s\S]{0,900}?\n/, /async function buildWakePromptV2[\s\S]{0,400}/]) {
    const m = bridge.match(re);

    if (m) assert.ok(!/sleepStages|睡眠阶段|N3|REM/.test(m[0]), '唤醒提示里没有睡眠阶段');
  }

  assert.ok(!/sleepStages|sleep-stages/.test(fs.readFileSync(path.join(ROOT, 'src', 'mcp-snowluma-safe.js'), 'utf8')), '工具说明里没有它');

  // 模块本身：不联网、不开子进程、不碰激素 / 提示 / 别的器官，只读写自己的两个文件
  const mod = fs.readFileSync(path.join(ROOT, 'src', 'sleep-stages.js'), 'utf8');
  const imports = [...mod.matchAll(/^import[^;]*from '([^']+)'/gm)].map((m) => m[1]).sort();

  assert.deepEqual(imports, ['./body-common.js', './hormone-shadow.js', './hormones.js', 'node:fs', 'node:path'], '只 import 这些');
  assert.ok(!/\bfetch\(|child_process|node:http|node:net|process\.exit|process\.kill/.test(mod));
  assert.ok(!/hormoneRecord|\.record\(|setEnabled\(.*hormone/.test(mod.replaceAll(/\/\/.*$/gm, '')), '不写激素');

  // 校验：本模块没有改 hormones.js（它的导出和默认值还是原来的）
  const hormones = await import('../src/hormones.js');

  assert.equal(hormones.DEFAULTS.sleepy.base, 0.15);
  assert.equal(hormones.DEFAULTS.sleepy.asleepHalfLifeMin, 120);
  assert.equal(hormones.DEFAULTS.sleepy.awakePerHour, 0.05);
  ok('叫醒转真：三处先判断再叫醒再记账、有开关退回老规则、提示里没有睡眠阶段、模块只 import 该 import 的、不写激素');
}

// ⑪ 神经通路图的数据表格式（候选）
{
  assert.deepEqual(checkGraph({ NODES: ss.NODES, EDGES: ss.EDGES, MODULATES: ss.MODULATES }, ['brainstem', 'scn', 'hypothalamus']), [], '格式没问题');
  assert.ok(ss.NODES.every((n) => /睡|褪黑素/.test(n.part)));
  const bodyShadow = await import('../src/body-shadow.js');

  assert.ok(!bodyShadow.bodyGraph().NODES.some((n) => n.module === 'sleep-stages'), '还没有注册进身体层的图（身体层快照不受影响）');
  ok('神经通路图数据格式合法（候选，暂未注册，不影响身体层 / 神经层）');
}

// ⑫ 校准日汇总
{
  const rows = [
    { k: 'stim', src: 'owner_private', stage: 'N3', would: false, delay: 40, actual: true, agree: false },
    { k: 'stim', src: 'owner_private', stage: 'REM', would: true, delay: null, actual: true, agree: true },
    { k: 'stim', src: 'owner_private', stage: 'N3', would: false, delay: null, actual: true, agree: false },
    { k: 'stim', src: 'owner_private', stage: 'N2', would: false, delay: 20, actual: true, agree: false },
    { k: 'stim', src: 'group_chat', stage: 'N2', would: false, delay: null, actual: false, agree: true },
    { k: 'stim', src: 'poke_owner', stage: 'N1', would: true, delay: null, actual: null, agree: null },
    { k: 'night', night: 'x', sleptMin: 400 }, null, { k: 'other' },
  ];
  const r = ss.summarizeLog(rows);

  assert.equal(r.stim, 6);
  assert.equal(r.bySrc.owner_private.n, 4);
  assert.equal(r.bySrc.owner_private.wouldRate, 0.25);
  assert.equal(r.bySrc.owner_private.agreeRate, 0.25);
  assert.equal(r.bySrc.owner_private.disagree, 3);
  assert.equal(r.bySrc.group_chat.agreeRate, 1);
  assert.equal(r.bySrc.poke_owner.agreeRate, null, '不详的没有一致率');
  assert.deepEqual(r.ownerPrivate, { n: 4, delayed: 3, delayedRate: 0.75, delayMaxMin: 40, delayAvgMin: 30, never: 1, notCall: 0 });
  { const r2 = ss.summarizeLog([...rows, { k: "stim", src: "owner_private", stage: "N2", would: false, why: "not-a-call", delay: null }]);
    assert.equal(r2.ownerPrivate.notCall, 1, "不是叫她的单独数"); assert.equal(r2.ownerPrivate.never, 1, "不算进叫不醒"); assert.equal(r2.ownerPrivate.delayed, 3); }
  assert.equal(r.byStage.N3.wouldRate, 0);
  assert.equal(r.nights.length, 1);
  assert.deepEqual(ss.summarizeLog(null).ownerPrivate.n, 0);
  ok('校准汇总：按阶段会醒的比例、老大私聊被延迟的次数 / 最长 / 平均 / 一直不醒、一致率');
}

// ⑬ 控制台：睡眠块里带上 stages，缺文件说清楚，读不出来不抛，没有号码泄露
{
  const dir = tmp();
  const brains = { brainOf: () => ({ indexDir: path.join(dir, 'idx') }) };
  const organs = createOrgans({ brains, stateDirOf: () => dir, now: () => T0 + 5 * MIN, memoryPort: 1, sleepCacheMs: 0 });

  const miss = await organs.sleep.read('fish');

  assert.equal(miss.ok, true);
  assert.deepEqual([miss.stages.ok, miss.stages.missing], [false, true], '没有快照：stages 说还没有数据');

  const { shadow, ctl } = mkShadow(dir);

  ctl.asleep = true; ctl.since = T0; ctl.clock = T0; shadow.tick();
  shadow.stimulus({ kind: 'private', fromOwner: true, text: '醒醒 小鲸鱼', names: ['小鲸鱼'], actualWake: false, now: T0 + 30 * MIN });
  shadow.stimulus({ kind: 'group', text: SECRET, now: T0 + 31 * MIN });
  ctl.clock = T0 + 40 * MIN; shadow.tick();

  const r = await organs.sleep.read('fish');
  const s = r.stages;

  assert.equal(s.ok, true);
  assert.equal(s.now.asleep, true);
  assert.ok(['N1', 'N2', 'N3', 'REM', 'W'].includes(s.now.stage));
  assert.ok(s.now.thr > 0 && s.now.melatonin >= 0 && s.now.pressure > 0);
  assert.ok(s.night.segments.length > 5 && s.night.cycles.length >= 1);
  assert.equal(s.recent.length, 2);
  assert.equal(s.recent[0].src, 'group_chat', '新的在前');
  assert.ok(s.recent.every((x) => typeof x.would === 'boolean' && x.label));
  assert.ok(s.stats.rows.find((x) => x.src === 'owner_private').n === 1);
  assert.ok(!JSON.stringify(s).includes('SECRET'), '页面数据里没有原文');
  assert.equal(s.stale, false);

  // 快照被写坏了：不抛
  fs.writeFileSync(path.join(dir, 'sleep-stages-fish.json'), '{"v":1,"now":');

  const bad = await organs.sleep.read('fish');

  assert.equal(bad.ok, true);
  assert.equal(bad.stages.ok, false);
  assert.match(bad.stages.reason, /暂时读不到/);

  // 睡眠块本来的东西还在（记忆服务连不上也是原来的样子）
  assert.ok(r.strength && r.dreams && 'report' in r);
  assert.equal((await organs.sleep.read('nobody')).ok, false);

  // 页面
  const html = fs.readFileSync(path.join(ROOT, 'public', 'daughters.html'), 'utf8');

  for (const t of ['function renderStages(', 'function hypnogram(', '睡眠阶段与叫醒阈值', '脑干网状激活系统', 'VLPO', '松果体', '腺苷', '睡眠惯性', '按阶段会不会醒 vs 实际', '延迟']) assert.ok(html.includes(t), `页面上有「${t}」`);

  assert.match(html, /function renderSleep\(who, c, d\) \{[\s\S]{0,300}renderStages\(d\.stages\)/, '睡眠块里调了它');

  const views = html.slice(html.indexOf('function hypnogram('), html.indexOf('function renderSleep('));

  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(views), '不拼 HTML');

  const src = fs.readFileSync(path.join(ROOT, 'src', 'daughters-organs.js'), 'utf8');

  assert.ok(!/writeFile|appendFile|rmSync|unlink|rename|mkdir|createWriteStream/.test(src.replaceAll(/^\s*\/\/.*$/gm, '')), '控制台读取模块仍然只读');
  assert.ok(!/from\s+['"]\.\/sleep-stages/.test(src), '不 import 被读的器官模块');
  ok('控制台：睡眠块带 stages（现在的阶段 / 今晚的时间线 / 统计 / 最近几次会不会醒 vs 实际）、缺文件和写坏都不抛、无原文、页面有人体部位说明且不拼 HTML、读取模块仍只读');
}

// ⑬之二 叫醒后几秒又倒头睡：另开一晚，后面照样叫得醒（2026-11-03 姐姐 23:29 重睡后谁叫都不算）
{
  const dir = tmp();
  const { shadow, ctl } = mkShadow(dir, { who: 'sister' });
  const call = { kind: 'private', fromOwner: true, text: '姐姐醒醒', names: ['姐姐'] };
  const shake = { kind: 'touch', fromSister: true, strength: 1 };

  // 跟真事一样：18:28:42 睡下，18:29:00 被叫醒，18:29:06 又睡下（入睡时刻离这一晚开头不到 2 分钟）
  ctl.asleep = true; ctl.since = T0; ctl.clock = T0;
  shadow.tick();
  ctl.clock = T0 + 18e3;
  shadow.stimulus({ ...call, actualWake: true, now: ctl.clock });
  assert.equal(shadow.judge({ ...call, now: ctl.clock + 1000 }), null, '刚叫醒、还没睡回去：这一晚不再判');

  const night1 = shadow.snapshot().night.id;
  ctl.since = T0 + 24e3; ctl.clock = T0 + 24e3;
  const v = shadow.judge({ ...shake, now: ctl.clock + 60 * MIN });

  assert.ok(v, '倒头又睡以后，摇她这一下有判断（不再是 null）');
  assert.equal(shadow.snapshot(ctl.clock + 60 * MIN).now.asleep, true);
  assert.ok(shadow.snapshot(ctl.clock + 60 * MIN).night.actualWakeAt === 0, '新的一晚没挂着「叫醒过」');
  assert.ok(night1, '上一晚有记录');

  // 叫醒没生效（她一直睡着，入睡时刻没变）：2 分钟后也另开一晚
  const d2 = tmp();
  const b = mkShadow(d2, { who: 'fish' });

  b.ctl.asleep = true; b.ctl.since = T0; b.ctl.clock = T0 + 100 * MIN;
  b.shadow.tick();
  b.shadow.stimulus({ ...call, names: ['小鲸鱼'], text: '小鲸鱼醒醒', actualWake: true, now: b.ctl.clock });
  assert.equal(b.shadow.judge({ ...call, now: b.ctl.clock + 30e3 }), null, '叫醒后半分钟内不判（等她真起来）');
  assert.ok(b.shadow.judge({ ...call, now: b.ctl.clock + 3 * MIN }), '叫醒 3 分钟了她还睡着：另开一晚，照样能判');
  // 转真以后，回复检查 / 主动检查不能绕过判断把睡着的她叫起来（老大私聊也一样；控制台手动 admin 除外）；刚睡下又睡不重复整理做梦
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');

  assert.ok(bridgeSrc.includes('if (asleepWakeBlocked({ ownerPrivate, reason, live: sleepWakeLiveV2() })) {'), '睡着时的唤醒门：转真后只看判断（表见 test-sleep-wake-gate）');
  assert.match(bridgeSrc, /function sleepReplayAndDreamV2\(\) \{\n\s+if \(Date\.now\(\) - lastSleepReplayAt < DREAM_MIN_GAP_MS\) return;/, '睡眠整理 15 分钟内只跑一次');

  const sisterSrc = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');

  assert.ok(sisterSrc.includes('atMe: atsSister(event, cfg.selfQQ, myMsgIds)'), '姐姐的叫醒只把真的 @ / 回复当 atMe，提到名字走「叫的用法」判断');
  ok('叫醒后几秒又睡下 / 叫醒没生效：都另开一晚，后面的叫和摇照样算；回复检查不绕过判断；整理做梦不重复');
}

// ⑭ 接线和文档
{
  const harness = fs.readFileSync(path.join(ROOT, 'scripts', 'audit-bridge-harness.mjs'), 'utf8');

  assert.match(harness, /startSleepStages:\s*\(\)\s*=>/, '审计台给 bridge 的新 import 补了桩');

  const doc = fs.readFileSync(path.join(ROOT, 'workspace', '大脑方案-2026-10-29.md'), 'utf8');

  for (const t of ['睡眠阶段与叫醒阈值', '脑干网状激活系统', 'VLPO', '按阶段会醒的比例', '延迟']) assert.ok(doc.includes(t), `大脑方案里写了「${t}」`);

  assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'sleep-stages-report.mjs')), '校准汇总脚本在');
  ok('审计台补了桩；大脑方案里有器官清单项和校准指标；校准汇总脚本在');
}

console.log(`\n共 ${passed} 组全部通过`);
