// 2026-12-16 老大「白珑要全部补齐」：共用模块里原来只算两个人的四处，改成三个人后的测试。
//   ① 小房子三个人轮流说话（src/house-turns.js：每人一个状态文件，看「别人里有谁正往外发 / 先排上」，三个人也不会绕圈互相等）
//   ② 守灯三个人轮（src/home.js：排班在 共享/家/守灯排班.json，watchState 返回里看得出轮到谁，包括 sanmei）
//   ③ 老大教梗给三份（控制台 /api/memes/teach、图书馆的 teach 认白珑，梗本按人分）
//   ④ 留下瞬间、翻旧瞬间时通知记忆服务认她（sister/qq-mcp.mjs 按她的 brain id 发）
// 全部用临时目录，不碰活的状态文件、真的家、真的梗本；不起任何程序。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHouseTurn, createHouseSeat, houseTurnFile, readOtherHouseTurns, yieldToWhom, sendingOther, shouldYield, HOUSE_TIE_ORDER } from '../src/house-turns.js';
import { watchState, readWatchRota, watchNightOf, WATCH_ROTA_FILE, HOME_DIR_NAME } from '../src/home.js';
import { createMemeBook, createMemeConsole } from '../src/meme-book.js';
import { teachTargets } from '../src/library-console.js';
import { createBrains } from '../src/brains.js';
import { residentBrain } from '../sister/qq-mcp-who.mjs';
import { brainRememberMoment, brainSelfRead } from '../src/brain-client.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'three-shared-'));

// ① 小房子 ─────────────────────────────────────────────────────────────
{
  assert.equal(houseTurnFile('R', 'sanmei'), path.join('R', 'sanmei', 'state', 'house-turn-sanmei.json'));
  assert.equal(houseTurnFile('R', 'sister'), path.join('R', 'sister', 'state', 'house-turn-sister.json'));
  assert.equal(houseTurnFile('R', 'fish'), path.join('R', 'state', 'house-turn-fish.json'));
  assert.deepEqual(HOUSE_TIE_ORDER, ['fish', 'sister', 'sanmei'], '一样早：妹妹、姐姐、白珑');

  const root = path.join(tmp, 'house');
  let t = 100_000;
  const now = () => t;
  const seat = createHouseSeat({ root, who: 'sanmei', now });
  const sis = createHouseTurn({ file: houseTurnFile(root, 'sister'), now });
  const fish = createHouseTurn({ file: houseTurnFile(root, 'fish'), now });
  assert.equal(fs.existsSync(houseTurnFile(root, 'sanmei')), false, '建的时候不写');
  seat.init(); sis.init(); fish.init();
  assert.equal(JSON.parse(fs.readFileSync(houseTurnFile(root, 'sanmei'), 'utf8')).state, 'idle', '白珑写她自己的 sanmei/state/house-turn-sanmei.json');
  assert.deepEqual(readOtherHouseTurns(root, 'sanmei', { now: t }).map((x) => x.who).sort(), ['fish', 'sister'], '白珑看两个姐姐');
  assert.deepEqual(readOtherHouseTurns(root, 'sister', { now: t }).map((x) => x.who).sort(), ['fish', 'sanmei'], '姐姐看妹妹和白珑');
  assert.deepEqual(readOtherHouseTurns(root, 'fish', { now: t }).map((x) => x.who).sort(), ['sanmei', 'sister'], '妹妹看姐姐和白珑');

  // 都闲着：不让
  assert.equal(seat.yieldTo(t), null);
  // 姐姐只是在想：不让（11-09 老大：不用严格一来一回）
  t = 101_000; sis.set('thinking');
  assert.equal(seat.yieldTo(100_500), null, '只是在想不让');
  // 姐姐正一句一句往外发：让
  t = 102_000; sis.noteSent('第一句');
  const y = seat.yieldTo(100_500);
  assert.equal(y?.who, 'sister'); assert.equal(y.sending, true, '正往外发就让');
  assert.equal(sendingOther(readOtherHouseTurns(root, 'fish', { now: t }), t)?.who, 'sister', '妹妹的回复检查也看得见');
  t = 102_000 + 5000;
  assert.equal(seat.yieldTo(100_500), null, '上一句发完好几秒了不让');
  sis.set('idle');
  // 二姐先排上：让
  t = 110_000; fish.set('pending');
  assert.equal(seat.yieldTo(115_000)?.who, 'fish', '二姐先排上就让');
  assert.equal(seat.yieldTo(105_000), null, '我先排上就不让');
  fish.set('idle');

  // 三个人都排着：任何时间组合都只有一个人「不用让」（两两比的一样早不传递，旧写法会绕成一圈）
  const mk = (who, since) => ({ who, t: { state: 'pending', since, turnSince: 0, sent: [] } });
  const people = ['fish', 'sister', 'sanmei'];
  const cases = [[0, 1500, 3000], [3000, 1500, 0], [1500, 0, 3000], [0, 0, 0], [0, 5000, 10_000], [10_000, 5000, 0], [2500, 0, 1500], [0, 2100, 1000]];

  for (const times of cases) {
    const all = people.map((w, i) => mk(w, times[i]));
    const free = people.filter((w, i) => yieldToWhom({ me: w, mySince: times[i], others: all.filter((x) => x.who !== w), now: 50_000 }) === null);
    assert.equal(free.length, 1, `排队 ${times.join('/')} 只有一个人先说（现在是 ${free.join(',') || '没人'}）`);
  }

  // 当年绕圈的那组：白珑 0、姐姐 1.5 秒、妹妹 3 秒 → 白珑和姐姐算一样早，姐姐先；妹妹晚了 3 秒，等
  {
    const all = [mk('sanmei', 0), mk('sister', 1500), mk('fish', 3000)];
    const who = (me) => yieldToWhom({ me, mySince: all.find((x) => x.who === me).t.since, others: all.filter((x) => x.who !== me), now: 50_000 })?.who ?? null;
    assert.deepEqual([who('sanmei'), who('sister'), who('fish')], ['sister', null, 'sister']);
  }

  // 两个人时跟原来的 shouldYield 一样
  for (const [a, b] of [[3000, 7000], [7000, 3000], [5000, 5000], [5000, 6500], [6500, 5000]]) {
    const sisterOld = shouldYield({ mySince: a, other: { state: 'pending', since: b }, tieYield: true });
    const sisterNew = yieldToWhom({ me: 'sister', mySince: a, others: [mk('fish', b)] }) !== null;
    const fishOld = shouldYield({ mySince: b, other: { state: 'pending', since: a }, tieYield: false });
    const fishNew = yieldToWhom({ me: 'fish', mySince: b, others: [mk('sister', a)] }) !== null;
    assert.deepEqual([sisterNew, fishNew], [sisterOld, fishOld], `两个人 ${a}/${b} 跟原来一样`);
  }

  // 交错标注：姐姐开始想之后白珑又说了话
  t = 200_000; sis.set('thinking');
  t = 201_000; seat.noteSent('我后来补的一句');
  assert.match(seat.crossNoteFor('sister', 203_000), /大姐开始想这句的时候，你后来说的「我后来补的一句」她还没看到/);
  assert.equal(seat.crossNoteFor('sanmei', 203_000), '', '自己不标');

  // 接线：三处程序都写自己、看别人
  const sm = read('sanmei/sanmei.mjs'), sister = read('sister/sister.mjs'), bridge = read('src/bridge.js');
  assert.match(sm, /createHouseSeat\(\{ root: ROOT, who: 'sanmei' \}\)/); assert.match(sm, /seat\.init\(\)/);
  assert.match(sm, /seat\.yieldTo\(p\.first\)/, '到点先看一眼'); assert.match(sm, /seat\.set\('thinking'\)/); assert.match(sm, /seat\.noteSent\(lines\[i\]\)/);
  assert.match(sm, /debounceMaxMs/, '攒消息的 debounceMs / debounceMaxMs 留着');
  assert.match(sister, /yieldToWhom\(\{ me: 'sister'/); assert.match(sister, /readOtherHouseTurns\(path\.join\(HERE, '\.\.'\), 'sister'\)/);
  assert.match(bridge, /yieldToWhom\(\{ me: 'fish'/); assert.match(bridge, /sendingOther\(readOtherHouseTurns\(ROOT, 'fish'\)\)/);
  assert.match(sister, /sanmeiId && from === sanmeiId \? 'sanmei'/, '姐姐给三妹的话也标交错'); assert.match(bridge, /isSanmeiQQ\(event\.user_id\) \? 'sanmei'/, '妹妹给三妹的话也标交错');
  ok('小房子三个人：各写各的状态文件、看别人里有谁正往外发 / 先排上；三个人都排着只有一个先说，不绕圈；两个人时跟原来一样；三处程序都接上');
}

// ② 守灯 ─────────────────────────────────────────────────────────────
{
  const root = path.join(tmp, 'watch');
  const bj = (s) => Date.parse(`${s}+08:00`);
  const sun = { sunrise: 6.5, sunset: 17 };
  // 没有排班文件：用默认（2026-12-16 起 妹妹/姐姐 → 姐姐/白珑 → 白珑/妹妹）
  assert.equal(readWatchRota(root).from, 'default');
  const at = (s) => watchState(bj(s), sun, root);
  assert.deepEqual([at('2026-12-16T20:00:00').who, at('2026-12-17T02:00:00').who], ['fish', 'sister'], '12-16 那夜跟原来一样');
  assert.deepEqual([at('2026-12-17T20:00:00').who, at('2026-12-18T02:00:00').who], ['sister', 'sanmei'], '12-17：姐姐前半夜、白珑后半夜');
  assert.deepEqual([at('2026-12-18T20:00:00').who, at('2026-12-19T03:00:00').who], ['sanmei', 'fish'], '12-18：白珑前半夜、妹妹后半夜');
  assert.equal(at('2026-12-19T20:00:00').who, 'fish', '轮完从头');
  const w = at('2026-12-18T03:00:00');
  assert.deepEqual([w.night, w.first, w.second, w.rest, w.part], ['2026-12-17', 'sister', 'sanmei', ['fish'], '后半夜'], '返回里有这一夜的排班和谁歇着');
  assert.match(w.text, /后半夜归三妹/); assert.match(w.text, /妹妹歇着/);
  const day = at('2026-12-18T12:00:00');
  assert.equal(day.lit, false); assert.equal(day.who, null); assert.equal(day.first, 'sanmei', '白天也看得到今晚谁守');
  assert.deepEqual([at('2026-10-31T20:00:00').who, at('2026-11-01T02:00:00').who], ['fish', 'sister'], '白珑来之前的夜照原来两个人');

  // 她们商量了改文件：只写一项就是天天一样；写了不认识的人那项不算；写坏了用默认
  fs.mkdirSync(path.join(root, HOME_DIR_NAME), { recursive: true });
  const f = path.join(root, HOME_DIR_NAME, WATCH_ROTA_FILE);
  fs.writeFileSync(f, JSON.stringify({ start: '2026-12-20', nights: [{ first: 'sanmei', second: 'sister' }, { first: 'owner', second: 'fish' }] }));
  assert.equal(readWatchRota(root).nights.length, 1, '不认识的人那项不算');
  assert.deepEqual([at('2026-12-25T20:00:00').who, at('2026-12-26T02:00:00').who], ['sanmei', 'sister']);
  fs.writeFileSync(f, '{坏的');
  assert.equal(readWatchRota(root).from, 'default');
  assert.equal(watchNightOf('2026-12-17', readWatchRota(root)).second, 'sanmei');

  // 真的排班文件在、读得出来；两边提醒按 part 说前后半夜，妹妹守后半夜时也去值班室
  const live = readWatchRota();
  assert.ok(live.nights.length > 0 && live.nights.every((n) => n.first && n.second));
  const sister = read('sister/sister.mjs'), bridge = read('src/bridge.js'), home = read('src/home.js');
  assert.doesNotMatch(sister, /后半夜归你守灯（你俩自己分的）/); assert.match(sister, /watch\.part === '前半夜' \? '日落了，灯该点上了，前半夜归你守'/);
  assert.match(bridge, /watch\.part === '前半夜' \? '日落了，灯该点上了，前半夜归你守'/); assert.match(bridge, /ws\.who === 'fish' && \(ws\.part === '后半夜' \|\| bjH >= 19\)/);
  assert.match(home, /watch: watchAt\(realMs, weather \|\| \{\}, root\)/, '控制台家页、3D 家的快照按同一份排班');
  ok('守灯三个人轮：默认按夜轮换前后半夜、白珑来之前照旧；排班文件她们能改（一项 = 天天一样，坏了用默认）；返回里有 who / first / second / rest；两边提醒跟着前后半夜');
}

// ③ 教梗三份 ─────────────────────────────────────────────────────────────
{
  assert.deepEqual(teachTargets('all'), ['fish', 'sister', 'sanmei']);
  assert.deepEqual(teachTargets(true), ['fish', 'sister', 'sanmei']);
  assert.deepEqual(teachTargets('both'), ['fish', 'sister'], 'both 还是姐妹俩');
  assert.deepEqual(teachTargets(['白珑', 'fish']), ['sanmei', 'fish']);

  const qq = path.join(tmp, 'qq');
  const brains = createBrains(qq);
  const books = {
    whale: createMemeBook({ brain: brains.brainOf('whale'), who: 'fish', name: '小鲸鱼', flushMs: 0 }),
    sister: createMemeBook({ brain: brains.brainOf('sister'), who: 'sister', name: '姐姐', flushMs: 0 }),
    sanmei: createMemeBook({ brain: residentBrain(qq, 'sanmei'), who: 'sanmei', name: '白珑', flushMs: 0 })
  };
  const mc = createMemeConsole({ books });
  const call = async (pathname, method, body) => {
    let out = null;
    const url = new URL(`http://x${pathname}`);
    await mc.handle({ req: { method, headers: {} }, url, sendJson: (j, code = 200) => { out = { code, j }; }, readBody: () => Promise.resolve(body) });

    return out;
  };

  const r = await call('/api/memes/teach', 'POST', { who: 'all', trigger: '蓝色大肥鱼', meaning: '外号', confirm: true });
  assert.equal(r.code, 200, JSON.stringify(r.j)); assert.deepEqual(r.j.results.map((x) => x.who), ['whale', 'sister', 'sanmei'], '三个人各一份');

  for (const [k, b] of Object.entries(books)) {
    b.flush?.();
    assert.ok(b.list().some((m) => m.trigger === '蓝色大肥鱼'), `${k} 的梗本里有`);
  }

  assert.ok(fs.existsSync(path.join(qq, 'sanmei', 'home', '脑子', '长期', '梗本.json')), '白珑那份写在她自己脑子的 长期/梗本.json');
  const listed = await call('/api/memes/list?who=sanmei', 'GET');
  assert.equal(listed.j.who, 'sanmei', '列她的');

  const bridge = read('src/bridge.js'), lib = read('public/library.html');
  assert.match(bridge, /sanmeiMemeBook = \(\(\) => \{ try \{ return createMemeBook\(\{ brain: brainOf\('sanmei'\)/);
  assert.match(bridge, /teach: \{ fish: [^\n]*sanmei: \(p\) => sanmeiMemeBook\.teach\(p\)/, '图书馆页的「教给她们」也接上');
  assert.match(lib, /const PEOPLE = \{fish: '小鲸鱼', sister: '姐姐', sanmei: '白珑'\}/, '图书馆页多一个勾');
  ok('教梗三份：all / true 是三个人、both 还是姐妹俩；控制台教梗写进三人各自的梗本；桥接和图书馆页都接上白珑');
}

// ④ 瞬间通知认她 ───────────────────────────────────────────────────────
{
  const qm = read('sister/qq-mcp.mjs');
  assert.doesNotMatch(qm, /if \(IS_SISTER\) brainRememberMoment/, '不再只有大姐发');
  assert.doesNotMatch(qm, /if \(IS_SISTER\) brainSelfRead/);
  assert.match(qm, /brainRememberMoment\(\{ brain: IS_SISTER \? 'sister' : WHO \}\)/);
  assert.match(qm, /brainSelfRead\(\{ brain: IS_SISTER \? 'sister' : WHO, how: 'moment'/);
  const posts = [];
  const post = (p, body) => { posts.push([p, body.brain]);

 return Promise.resolve({ ok: true }); };

  brainRememberMoment({ brain: 'sanmei', post });
  brainSelfRead({ brain: 'sanmei', how: 'moment', items: [{ epId: 'e1' }], post });
  await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.deepEqual(posts, [['/remember-moment', 'sanmei'], ['/hippocampus/self-read', 'sanmei']]);
  const reg = JSON.parse(read('brain/brains.json'));
  assert.ok(reg.brains.sanmei, 'brains.json 里登记了她（检索服务按这个 id 认）');
  ok('留下瞬间 / 翻旧瞬间：白珑那份工具也通知记忆服务，按她的 brain id「sanmei」');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 组`);
