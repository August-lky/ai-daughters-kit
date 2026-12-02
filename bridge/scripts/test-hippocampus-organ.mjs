// 海马体器官（2026-11-06，src/organs/hippocampus-organ.js）的测试：全在临时目录里，假的记忆服务回应（注入），不连真的服务、不碰真脑子。
//   ① 日界：北京时间零点，扣掉 state/clock-skew.json 的偏差（跟 brain/hippocampus.py 一样）
//   ② 服务回了：原样给出、标 from:'service'，存一份「上次的样子」（五分钟最多存一回）
//   ③ 服务没回 / 旧版本：拿上次的样子 + 现数今天记了几件、递过去几回，标 from:'snapshot'、service.up=false；连上次的样子都没有就 from:'files'
//   ④ 神经图取数：第一次只对齐不补旧的；新瞬间 / 新瞬间文件 / 经历库 add·update·merge / 递过去（有东西的）/ 自己搜 → remembered / recalled；
//      一回同一种只出一个事件；文件被截短重写对齐到末尾；hormone-feed 每分钟取一次，海马体节点真的亮
//   ⑤ 神经图：remembered / recalled 打到海马体（自己搜还带楔前叶）
//   ⑥ 汇总点：服务在 ok、没开 hot + 闪、记了几件 / 想起几次 / 用上几段 / 最近一觉 / 双轨；号码打码；两个人各算各的
//   ⑦ 记忆服务断太久：超过 15 分钟、看门拉过还没好，给妈妈留一句话（一次断一回）
// 单独跑：node scripts/test-hippocampus-organ.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSummary, ORGANS_NOT_ON_PAGE_YET } from '../src/daughters-organs.js';
import { createHormoneFeed } from '../src/hormone-feed.js';
import { createRegistry, eventInputs, makeContext } from '../src/nerves.js';
import { createHippocampusDownWatch, createHippocampusTap, dayStartOf, hippocampusOrgan, hippocampusSnapshotFile, liveCounts } from '../src/organs/hippocampus-organ.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hippo-organ-'));
const mk = (name) => { const d = path.join(work, name); fs.mkdirSync(d, { recursive: true }); return d; };
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const append = (file, rows) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join('')); };
const DAY = 864e5;
const SKEW = 3 * 3600e3;
const REAL_DAY0 = Date.parse('2026-11-06T00:00:00+08:00');
const DAY0 = REAL_DAY0 + SKEW;
const NOW = DAY0 + 15 * 3600e3;
const FISH = (root) => path.join(root, '家', '小鲸鱼', '脑子');
const SIS = (root) => path.join(root, 'sister', 'home', '脑子');

try {
  // ① 日界
  {
    const root = mk('day');
    assert.equal(dayStartOf(root, Date.parse('2026-11-06T15:00:00+08:00')), REAL_DAY0, '没量过偏差：就按北京零点');
    write(path.join(root, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: SKEW }));
    assert.equal(dayStartOf(root, NOW), DAY0, '本机快 3 小时：日界跟着挪');
    assert.equal(dayStartOf(root, DAY0 - 1), DAY0 - DAY, '本机看是今天 02:59、其实是昨天 23:59 → 还算昨天');
    ok('日界：北京时间零点，扣掉本机时钟偏差');
  }

  // ② ③ 服务回了 / 没回
  {
    const root = mk('organ');
    write(path.join(root, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: SKEW }));
    const status = { ok: true, version: 1, brain: 'whale', encode: { moments: { today: 3 }, experiences: { today: { add: 1, update: 0, merge: 0 } } }, recall: { offered: { calls: 9 }, self: { calls: 1 }, used: { used: 2, judged: 8 } }, service: { up: true, ready: true } };
    let calls = 0;
    const up = async () => { calls += 1; return { status: 200, body: status }; };
    const a = await hippocampusOrgan(root, 'fish', { fetchStatus: up, now: NOW });
    assert.equal(a.from, 'service');
    assert.equal(a.who, 'fish');
    assert.equal(a.recall.used.used, 2);
    const snapFile = hippocampusSnapshotFile(root, 'fish');
    assert.ok(fs.existsSync(snapFile), '存了上次的样子');
    const t1 = fs.statSync(snapFile).mtimeMs;
    await hippocampusOrgan(root, 'fish', { fetchStatus: async () => ({ status: 200, body: { ...status, encode: { moments: { today: 99 } } } }), now: NOW });
    assert.equal(JSON.parse(fs.readFileSync(snapFile, 'utf8')).status.encode.moments.today, 3, '五分钟内不重存');
    assert.equal(fs.statSync(snapFile).mtimeMs, t1);
    assert.ok(!fs.existsSync(hippocampusSnapshotFile(root, 'sister')), '姐姐的没被写');

    // 服务断了：今天又记了两段瞬间、递过去一回（服务断着本来就不会再递，这里只看数得对不对）
    append(path.join(FISH(root), '瞬间', 'private_1.jsonl'), [{ id: 'a', at: DAY0 + 1000 }, { id: 'b', at: DAY0 + 2000 }, { id: 'old', at: DAY0 - 1000 }]);
    append(path.join(FISH(root), '.索引', 'recall-log.jsonl'), [{ at: DAY0 + 5000, picks: [{ th: 'x' }] }]);
    assert.deepEqual(liveCounts(root, 'fish', { now: NOW }), { day0: DAY0, moments: 2, offered: 1, self: 0 });
    const down = await hippocampusOrgan(root, 'fish', { fetchStatus: async () => null, now: NOW });
    assert.equal(down.ok, true);
    assert.equal(down.from, 'snapshot');
    assert.equal(down.stale, true);
    assert.equal(down.service.up, false);
    assert.match(down.service.reason, /没有回应/);
    assert.equal(down.live.moments, 2);
    assert.equal(down.encode.moments.today, 3, '上次的样子原样带着');
    const old = await hippocampusOrgan(root, 'fish', { fetchStatus: async () => ({ status: 404, body: { ok: false, error: 'not found' } }), now: NOW });
    assert.match(old.service.reason, /旧版本/);
    const none = await hippocampusOrgan(root, 'sister', { fetchStatus: async () => { throw new Error('boom'); }, now: NOW });
    assert.equal(none.from, 'files', '姐姐没有上次的样子：只给现数的');
    assert.equal(none.service.up, false);
    assert.equal(none.live.moments, 0);
    assert.equal((await hippocampusOrgan(root, 'nobody')).ok, false);
    assert.equal(calls, 1);
    ok('门面：服务回了原样给、存上次的样子（五分钟一回）；没回 / 旧版本 / 抛错 → 上次的样子 + 现数的，标服务没开；姐妹各存各的');
  }

  // ④ 神经图取数
  {
    const root = mk('tap');
    const fish = FISH(root);
    append(path.join(fish, '瞬间', 'private_1.jsonl'), [{ id: 'old', at: 1 }]);
    append(path.join(fish, '.索引', 'recall-log.jsonl'), [{ at: 1, picks: [{ th: 'a' }] }]);
    const tap = createHippocampusTap({ root, who: 'fish' });
    assert.deepEqual(tap.drain(), [], '第一次只对齐，不补以前的');
    append(path.join(fish, '瞬间', 'private_1.jsonl'), [{ id: 'm1', at: 2 }]);
    append(path.join(fish, '瞬间', 'group_9.jsonl'), [{ id: 'g1', at: 2 }, { id: 'g2', at: 3 }]); // 新会话的新文件，从头算
    append(path.join(fish, '经历', '经历.jsonl'), [{ op: 'add', id: 'e1' }, { op: 'update', id: 'e1' }, { op: 'scene', id: 'e1' }, { op: 'merge', id: 'e2' }]);
    append(path.join(fish, '.索引', 'recall-log.jsonl'), [{ at: 2, picks: [{ th: 'a' }] }, { at: 3, picks: [] }, { at: 4, picks: [{ th: 'b' }, { th: 'c' }] }]);
    append(path.join(fish, '.索引', 'search-log.jsonl'), [{ at: 5, picks: [{ th: 'a' }] }]);
    fs.appendFileSync(path.join(fish, '瞬间', 'private_1.jsonl'), '{"id":"半截'); // 还没写完的一行，不算
    assert.deepEqual(tap.drain(), [
      { type: 'remembered', what: 'moment', n: 3 },
      { type: 'remembered', what: 'experience', n: 3 },
      { type: 'recalled', how: 'offered', n: 2 },
      { type: 'recalled', how: 'self', n: 1 }
    ]);
    assert.deepEqual(tap.drain(), [], '没有新的就什么都不出');
    fs.appendFileSync(path.join(fish, '瞬间', 'private_1.jsonl'), '"}\n');
    assert.deepEqual(tap.drain(), [{ type: 'remembered', what: 'moment', n: 1 }], '半截那行写完了才算');
    fs.writeFileSync(path.join(fish, '.索引', 'recall-log.jsonl'), `${JSON.stringify({ at: 9, picks: [{ th: 'z' }] })}\n`); // 截短重写
    assert.deepEqual(tap.drain(), [], '文件被截短重写：对齐到末尾，不重放');
    const sis = createHippocampusTap({ root, who: 'sister' });
    sis.drain();
    append(path.join(SIS(root), '.索引', 'recall-log.jsonl'), [{ at: 2, picks: [{ th: 'a' }] }]);
    assert.deepEqual(sis.drain(), [{ type: 'recalled', how: 'offered', n: 1 }], '姐姐读她自己的脑子（文件第一次出现时从头算）');
    assert.deepEqual(tap.drain(), [], '姐姐想起的不算到妹妹头上');
    ok('取数：第一次只对齐；新瞬间 / 新文件 / 经历 add·update·merge（归场景不算）/ 递过去有东西的 / 自己搜 → 一种一个事件；半截行、截短重写都不乱');

    // hormone-feed 每分钟取一次 → 神经图收到
    const stateDir = path.join(root, 'state');
    fs.mkdirSync(stateDir, { recursive: true });
    const got = [];
    const feed = createHormoneFeed({
      who: 'fish', stateDir, clock: () => NOW,
      createNerves: () => ({ record(ev) { got.push(ev); }, tick() {}, snapshot() { return null; }, setInterests() {} })
    });
    feed.tick();
    append(path.join(fish, '.索引', 'search-log.jsonl'), [{ at: 6, picks: [{ th: 'a' }] }]);
    append(path.join(fish, '瞬间', 'private_1.jsonl'), [{ id: 'm9', at: 7 }]);
    feed.tick();
    assert.deepEqual(got.filter((e) => e.type === 'remembered' || e.type === 'recalled'), [
      { type: 'remembered', what: 'moment', n: 1 }, { type: 'recalled', how: 'self', n: 1 }
    ]);
    ok('接进 hormone-feed：每分钟取一回，神经图收到 remembered / recalled（只喂神经图，不进激素）');
  }

  // ⑤ 神经图
  {
    const ctx = makeContext({ who: 'fish', registry: createRegistry() });
    const node = (ins) => ins.map((x) => `${x.node}:${x.s.toFixed(2)}`);
    assert.deepEqual(node(eventInputs({ type: 'remembered', what: 'moment', n: 1 }, ctx, { at: 1 })), ['hippocampus:0.40']);
    assert.deepEqual(node(eventInputs({ type: 'remembered', what: 'experience', n: 50 }, ctx, { at: 1 })), ['hippocampus:0.60'], '一晚几十条也封顶');
    assert.deepEqual(node(eventInputs({ type: 'recalled', how: 'offered', n: 1 }, ctx, { at: 1 })), ['hippocampus:0.28']);
    assert.deepEqual(node(eventInputs({ type: 'recalled', how: 'self', n: 1 }, ctx, { at: 1 })), ['hippocampus:0.55', 'precuneus:0.25'], '自己搜是主动回想，带楔前叶');
    ok('神经图：记下 / 想起打到海马体节点，自己搜还带楔前叶，条数多了封顶');
  }

  // ⑥ 汇总点
  {
    const NUM = '10178';
    const svc = {
      ok: true, from: 'service', service: { up: true, ready: true },
      encode: { moments: { today: 4 }, experiences: { today: { add: 2, update: 1, merge: 0 } } },
      recall: { offered: { calls: 10 }, self: { calls: 2 }, used: { used: 1, judged: 12 } },
      consolidate: { lastSleep: { reinforced: 27, fade: 3 } },
      store: { compare: { recent: { n: 50, top1Same: 0.18 } } },
      note: `号码 ${NUM}`
    };
    const a = buildSummary({ who: 'fish', hippocampus: svc }).organs.hippocampus;
    assert.equal(a.ok, true);
    assert.equal(a.tone, 'ok');
    assert.equal(a.note, '今天记了 7 件（瞬间 4、经历 3）；想起 12 次（自己搜 2）；递过去的用上 1 / 12 段；最近一觉加固 27、该淡化 3；双轨第一条对上 18%');
    assert.ok(a.level > 0 && a.level <= 1);
    assert.ok(!JSON.stringify(buildSummary({ who: 'fish', hippocampus: svc })).includes(NUM), '号码打码');
    const d = buildSummary({ who: 'fish', hippocampus: { ...svc, from: 'snapshot', service: { up: false }, live: { moments: 1, offered: 0, self: 0 } } }).organs.hippocampus;
    assert.equal(d.tone, 'hot');
    assert.equal(d.pulse, true);
    assert.match(d.note, /^记忆服务没开，她这会儿想不起事（下面有的是上次存下的样子）；今天记了 4 件（瞬间 1、经历 3）；想起 0 次/);
    const f = buildSummary({ who: 'sister', hippocampus: { ok: true, from: 'files', service: { up: false, reason: '记忆服务没有回应（它可能没开，或正在重建索引）' }, live: { moments: 0, offered: 0, self: 0 } } }).organs.hippocampus;
    assert.deepEqual([f.ok, f.tone], [false, 'none'], '服务从没回应过、也没存过样子：算没数据，灰');
    assert.equal(f.note, '还没有数据（记忆服务没有回应（它可能没开，或正在重建索引））');
    assert.equal(buildSummary({ who: 'fish', hippocampus: { ...svc, service: { up: true, ready: false } } }).organs.hippocampus.tone, 'warn', '服务在、索引还没好');
    assert.equal(buildSummary({ who: 'fish' }).organs.hippocampus.ok, false, '没数据灰掉');
    assert.equal(buildSummary({ who: 'fish', hippocampus: { ok: false, reason: '暂时读不到：x' } }).organs.hippocampus.note, '暂时读不到：x');
    assert.ok(!ORGANS_NOT_ON_PAGE_YET.includes('hippocampus'), '人体页的点和卡 11-06 加上了，点位对照不再跳过');
    const fx = buildSummary({ who: 'fish', hippocampus: { ...svc, store: { compare: { recent: { n: 50, top1Same: 0.18 }, fixed: { n: 12, top1Same: 0.75 } } } } }).organs.hippocampus;
    assert.match(fx.note, /双轨第一条对上 75%$/, '修过之后有数了就看修过之后的，不跟老管线混');
    ok('汇总点：服务在 ok / 断了 hot 并闪（从没回应过算没数据，灰）/ 索引没好 warn；记了几件、想起几次、用上几段、最近一觉、双轨；号码打码；没数据灰');
  }

  // ⑦ 断太久给妈妈留一句话
  {
    const MIN = 60e3;
    let t = 1000 * MIN;
    const notes = [];
    const logs = [];
    const watch = createHippocampusDownWatch({ notify: (x) => notes.push(x), log: (x) => logs.push(x), clock: () => t });
    const step = (state, min = 5) => { watch.tick(state); t += min * MIN; };

    step('up');
    step('down'); step('down'); watch.pulled();
    step('down');
    assert.equal(notes.length, 0, '才 10 分钟，看门刚拉过：等它起来');
    watch.tick('up');
    assert.equal(notes.length, 0, '拉起来就好了：不留话');

    step('down'); step('down'); step('down');
    watch.tick('down');
    assert.equal(notes.length, 0, '断满 15 分钟但看门没拉过（比如看门刚被关）：不说「拉过还没好」');
    watch.pulled();
    t += 5 * MIN;
    watch.tick('down');
    assert.equal(notes.length, 1, '超过 15 分钟、拉过还没好：留一句');
    assert.match(notes[0], /断了 20 分钟，看门拉过还没好，她俩这会儿想不起事/);
    t += 5 * MIN;
    watch.tick('down');
    t += 5 * MIN;
    watch.pulled();
    watch.tick('notReady');
    assert.equal(notes.length, 1, '一次断只留一回（拉起来在建索引也算同一次）');
    watch.tick('up');
    assert.match(logs.at(-1), /记忆服务好了/);
    assert.equal(notes.length, 1, '好了不再留话，只记日志');

    t += 60 * MIN;
    step('down'); step('down'); watch.pulled(); step('down');
    assert.equal(notes.length, 1);
    watch.tick('down');
    assert.equal(notes.length, 2, '好过之后又断，是新的一次');
    watch.tick('up');

    step('notReady'); step('notReady'); step('notReady');
    assert.equal(notes.length, 2);
    watch.tick('notReady');
    assert.match(notes[2], /索引 15 分钟了还没建好/, '开着但一直建不好：不用看门拉，满 15 分钟也留');
    watch.tick('up');

    let tries = 0;
    const flaky = createHippocampusDownWatch({ notify: () => { tries += 1; if (tries === 1) throw new Error('今天的通知已经 12 条了'); }, log: (x) => logs.push(x), clock: () => t });
    flaky.tick('down'); flaky.pulled();
    t += 16 * MIN;
    assert.doesNotThrow(() => flaky.tick('down'), '留话失败不能把看门搞死');
    assert.match(logs.at(-1), /留话没成/);
    flaky.tick('down');
    flaky.tick('down');
    assert.equal(tries, 2, '没留成下一轮再试，留成了就停');

    const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
    assert.match(bridge, /createHippocampusDownWatch\(\{ log, notify: \(text\) => momMailbox\.writeNotice\(\{ text, fromLabel: '海马体' \}\) \}\)/, '桥接的看门接上了，走信箱的通知（不叫 Claude、不进她们的上下文）');
    assert.match(bridge, /hippoDownWatch\.tick\('down'\);[\s\S]{0,200}hippoDownWatch\.pulled\(\);/, '问不到记一笔，真拉了才算拉过');
    ok('断太久：超过 15 分钟且拉过还没好才留一句，一次断只留一回，好了清零；开着但索引一直建不好也留；留话失败不影响看门、下一轮再试；桥接接上了');
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

console.log(`\n${passed} 组全部通过`);
