// 2026-11-11 老大：「按照现在的状态，跑一遍模拟测试，看看姐妹俩是否还会有潜在的问题」。
// 拿正式目录家里此刻的状态（共享/家、睡没睡、今天的聊天记录）复制到临时目录，按一天里常见的事走一遍；
// 每一步对三样：3D 家显示的（homeSnapshot）、两人各自「当下」里看到的（bodyFacts）、她们说出口会不会被「发前对一下」拦（claimIssues）。
// 只读正式目录，写全在临时目录。用法：node scripts/sim-day-1111.mjs [正式目录，默认 D:/qq-bridge]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { goTo, readWhere, reportWhere, homeSnapshot, ownerPresenceLine, HOME_DIR_NAME, roomName, useRealClock } from '../src/home.js';
import { tea, eat, cook } from '../src/kitchen.js';
import { touch } from '../src/touch.js';
import { bodyFacts, siblingNowLine, recentDoings } from '../src/sibling-now.js';
import { claimIssues, goingLine, goSibNote } from '../src/claim-check.js';

const LIVE = process.argv[2] || 'D:/qq-bridge';
const MIN = 60e3;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-day-'));
const problems = [];
const say = (s) => console.log(s);

// ── 复制此刻的状态 ──
fs.cpSync(path.join(LIVE, HOME_DIR_NAME), path.join(root, HOME_DIR_NAME), { recursive: true, filter: (src) => !/参考图|\.png$|\.bak-/.test(src) });
fs.mkdirSync(path.join(root, 'state'), { recursive: true });
fs.mkdirSync(path.join(root, 'sister', 'state'), { recursive: true });

for (const [from, to] of [['state/clock-skew.json', 'state/clock-skew.json'], ['state/sleep-state.json', 'state/sleep-state.json'], ['sister/state/sister-state.json', 'sister/state/sister-state.json']]) {
  try { fs.copyFileSync(path.join(LIVE, from), path.join(root, to)); } catch { /* 没有就算了 */ }
}

useRealClock(root); // 跟各进程一样按真实钟点说时间（偏差读复制过来的 clock-skew.json）
const today = new Date(Date.now() - JSON.parse(fs.readFileSync(path.join(root, 'state/clock-skew.json'), 'utf8')).skewMs + 8 * 3600e3).toISOString().slice(0, 10);

for (const dir of [['家', '小鲸鱼', '聊天记录'], ['sister', '聊天记录']]) {
  fs.mkdirSync(path.join(root, ...dir), { recursive: true });

  for (const f of fs.readdirSync(path.join(LIVE, ...dir)).filter((x) => x.startsWith(today))) fs.copyFileSync(path.join(LIVE, ...dir, f), path.join(root, ...dir, f));
}

const NAME = { fish: '妹妹', sister: '姐姐' };
const OTHER = { fish: 'sister', sister: 'fish' };
const CHAT_DOINGS = new Set(['owner', 'house', 'group', 'sisters', 'sanmeiTalk']); // 跟 sibling-now.js 同一份：在跟谁说话的那几句只给对方看
let T = Date.now();

// 睡没睡：两边的睡眠文件 + 在哪那份一起改（程序里两边是这么联动的）
function setSleep(who, on, until = T + 6 * 60 * MIN) {
  if (who === 'fish') fs.writeFileSync(path.join(root, 'state/sleep-state.json'), JSON.stringify(on ? { sleeping: true, until } : { sleeping: false }));
  else {
    const f = path.join(root, 'sister/state/sister-state.json');
    let s = {};

    try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* 新的 */ }

    s.sleep = on ? { until } : null;
    fs.writeFileSync(f, JSON.stringify(s));
  }
}

const asleepNow = (who) => { try { if (who === 'fish') { const s = JSON.parse(fs.readFileSync(path.join(root, 'state/sleep-state.json'), 'utf8'));

 return Boolean(s.sleeping) && (!s.until || s.until > T); }

 const s = JSON.parse(fs.readFileSync(path.join(root, 'sister/state/sister-state.json'), 'utf8'));

 return Boolean(s.sleep) && Number(s.sleep.until) > T; } catch { return false; } };

// 醒着时按正式记录里她真在做的（跟老爹说话、小房子里聊天……），没有才当闲着
const liveDoing = {};

for (const w of ['fish', 'sister']) { const d = readWhere(root, w)?.doing; liveDoing[w] = d && d !== 'sleep' ? d : 'idle'; }

const doingOf = (who) => (asleepNow(who) ? 'sleep' : liveDoing[who]);
const tick = (mins) => { T += mins * MIN;

 for (const w of ['fish', 'sister']) reportWhere(root, w, doingOf(w), T); };

/** 一步的核对：3D 显示 vs 两边看到的；truths 应该放行，lies 应该拦。 */
function check(step, { truths = [], lies = [] } = {}) {
  const snap = homeSnapshot(root, T);
  say(`\n■ ${step}`);

  for (const who of ['fish', 'sister']) {
    const w = snap.where[who] || {};
    const mine = bodyFacts(root, who, { now: T });
    const theirs = bodyFacts(root, OTHER[who], { now: T });
    say(`  3D ${NAME[who]}：${roomName(w.room)} · ${w.text}${w.doing === 'sleep' ? '（睡）' : ''}`);
    say(`     她自己看：${mine.self}`);
    say(`     对方看她：${theirs.sib}`);

    // 自己看的和对方看的得是同一件事：同一间屋、同样醒 / 睡
    const room = roomName(w.room);

    if (w.room && !mine.self.includes(room) && !/睡着|醒着$/.test(mine.self)) problems.push(`${step}：${NAME[who]}自己看到的没提 3D 里的「${room}」——${mine.self}`);
    if (w.room && !theirs.sib.includes(room) && !/睡着|醒着$/.test(theirs.sib)) problems.push(`${step}：${NAME[OTHER[who]]}看${NAME[who]}没提 3D 里的「${room}」——${theirs.sib}`);
    if ((w.doing === 'sleep') !== /睡着/.test(mine.self)) problems.push(`${step}：${NAME[who]} 3D 里${w.doing === 'sleep' ? '睡着' : '醒着'}，自己看到的是「${mine.self}」`);
    if ((w.doing === 'sleep') !== /睡着/.test(theirs.sib)) problems.push(`${step}：${NAME[who]} 3D 里${w.doing === 'sleep' ? '睡着' : '醒着'}，${NAME[OTHER[who]]}看到的是「${theirs.sib}」`);

    // 3D 的那句「在干嘛」要跟她们看到的对得上（「待着」可以不写；在跟谁说话那几句按设计只给对方看，她自己知道）
    const seen = (s) => s.includes(w.text) || s.includes(w.text.replace(/^在[^，]*边/, ''));
    if (w.text && w.text !== '待着' && w.doing !== 'sleep' && !CHAT_DOINGS.has(w.doing) && !seen(mine.self)) problems.push(`${step}：${NAME[who]} 3D 写「${w.text}」，她自己看到的没有——${mine.self}`);
    if (w.text && w.text !== '待着' && w.doing !== 'sleep' && !seen(theirs.sib)) problems.push(`${step}：${NAME[who]} 3D 写「${w.text}」，${NAME[OTHER[who]]}看到的没有——${theirs.sib}`);
    // 按钟点编的活动不该再出现（2026-11-11 晚：闲着只写「待着」）
    if (/^(吃早饭|吃午饭|弄晚饭|烤火发呆)$/.test(w.text || '')) problems.push(`${step}：${NAME[who]} 3D 还是按钟点编的「${w.text}」`);
  }

  for (const [who, text] of truths) {
    const iss = claimIssues(text, who, root, { now: T });

    if (iss.length > 0) problems.push(`${step}：${NAME[who]}说真话「${text}」被拦了——${iss.map((x) => x.fact).join('；')}`);

    say(`  ✔ ${NAME[who]}说「${text}」→ ${iss.length === 0 ? '放行' : `拦：${iss.map((x) => x.fact).join('；')}`}`);
  }

  for (const [who, text] of lies) {
    const iss = claimIssues(text, who, root, { now: T });

    if (iss.length === 0) problems.push(`${step}：${NAME[who]}说「${text}」跟家里对不上，没拦`);

    say(`  ✘ ${NAME[who]}说「${text}」→ ${iss.length === 0 ? '没拦' : `拦：${iss.map((x) => x.fact).join('；')}`}`);
  }
}

// ── 剧本 ──
const fishRoom0 = readWhere(root, 'fish')?.room, sisRoom0 = readWhere(root, 'sister')?.room;
say(`起点（正式目录此刻的副本）：妹妹 ${roomName(fishRoom0)}，姐姐 ${roomName(sisRoom0)}`);
say(`老爹那行（妹妹看）：${ownerPresenceLine(root, 'fish', T)}`);
say(`老爹那行（姐姐看）：${ownerPresenceLine(root, 'sister', T)}`);
tick(0);
check('0 此刻', {
  truths: [['fish', `我在${roomName(fishRoom0)}待着`], ['sister', `我在${roomName(sisRoom0)}`]],
  lies: [['fish', '我在菜地拔草呢'], ['sister', '妹妹睡着了']]
});

// 下面的剧本从两人都醒着开始（正式环境此刻可能有人在睡）
setSleep('fish', false); setSleep('sister', false); liveDoing.fish = 'idle'; liveDoing.sister = 'idle';

// 1 姐姐回圆客厅泡茶，写了妹妹一起
goTo(root, 'fish', 'living', { why: '回火边坐着', now: T });
tea(root, 'sister', { room: 'living', tea: '阿萨姆', with: ['妹妹'] }, { now: T });
tick(1);
check('1 姐姐在圆客厅泡茶「一起的：妹妹」', {
  truths: [['fish', '我跟姐姐在喝茶'], ['sister', '我们挨着喝茶呢'], ['fish', '我这会儿在圆客厅']],
  lies: [['fish', '我在露台吹风'], ['sister', '妹妹在楼上睡觉']]
});

// 2 一个多小时后：茶的那件到点
tick(62);
check('2 过了一个多钟头，喝茶那件到点', {
  truths: [['fish', '我还在火边坐着']],
  lies: []
});
const s2 = readWhere(root, 'sister');
say(`  姐姐喝完茶去了：${roomName(s2.room)}（${s2.text}）；妹妹：${roomName(readWhere(root, 'fish').room)}`);
// 2026-11-11 晚：茶到点后姐姐不被挪去灶台（原来 18:01 被放到灶台边「弄晚饭」）
if (s2.room !== 'living' || s2.text !== '待着') problems.push(`2：茶到点后姐姐被挪了——${roomName(s2.room)} · ${s2.text}（该留在圆客厅、写待着）`);

if (s2.room !== 'living') {
  const iss = claimIssues('我们还挨着坐呢', 'fish', root, { now: T });
  say(`  妹妹这时说「我们还挨着坐呢」→ ${iss.length > 0 ? '拦（对：姐姐已经不在圆客厅）' : '没拦'}`);

  if (iss.length === 0) problems.push('2：姐姐到点离开圆客厅后，妹妹说「我们还挨着坐呢」没拦');
}

// 3 妹妹说要去天台，人没动
const goingAt = T;
const said = [{ at: goingAt, text: '我去天台晒会儿太阳' }];
tick(4);
const gl = goingLine(root, 'fish', said, { now: T });
say(`\n■ 3 妹妹说「我去天台晒会儿太阳」，4 分钟没动\n  醒来看到：${gl ? JSON.stringify(gl).slice(0, 200) : '（没有提醒）'}`);

if (!gl) problems.push('3：妹妹说了去天台却没动，4 分钟后没有【说了要去】');

// 4 姐姐把妹妹抱到天台
goTo(root, 'sister', 'living', { why: '回来找她', now: T });
const carried = await touch(root, { from: 'sister', kind: 'carry', room: 'rooftop', now: T, rand: () => 0.1, waitWakeMs: 0 });
say(`\n  姐姐 carry：${carried.text}`);
tick(1);
check('4 姐姐把妹妹抱到屋顶', {
  truths: [['sister', '我把她抱到屋顶了'], ['fish', '姐姐把我抱上屋顶了'], ['fish', '我们在屋顶']],
  lies: [['fish', '我还在圆客厅'], ['sister', '我把她抱到了海滩']]
});

// 5 挪地方时理由写着对方在，对方却不在
goTo(root, 'sister', 'kitchen', { why: '下楼做饭', now: T });
tick(1);
const note = goSibNote(root, 'fish', 'garden', '去菜地陪姐姐', { now: T });
say(`\n■ 5 姐姐去厨房后，妹妹 go 菜地「去菜地陪姐姐」\n  工具回：${note || '（没提醒）'}`);

if (!note) problems.push('5：妹妹去菜地说陪姐姐，姐姐在厨房，没提醒');

// 6 一起吃饭，对方不在这屋
goTo(root, 'fish', 'rooftop', { why: '晒太阳', now: T });
cook(root, 'sister', { dish: '葱油饼', portions: 2 }, { now: T });
const r6 = eat(root, 'sister', { dish: '葱油饼', with: ['妹妹'] }, { now: T });
tick(1);
say(`\n■ 6 姐姐在厨房吃东西「一起的：妹妹」，妹妹在屋顶\n  姐姐看到：${r6.text}`);

if (!/不在这屋/.test(r6.text)) problems.push(`6：妹妹不在厨房，姐姐吃饭「一起的：妹妹」没说她不在——${r6.text}`);
if (readWhere(root, 'fish').room !== 'rooftop') problems.push('6：妹妹被程序挪下了屋顶');

check('6 姐姐厨房吃东西，妹妹在屋顶', { truths: [['sister', '我在厨房吃东西']], lies: [['sister', '我们一起吃着呢']] });

// 7 妹妹在屋顶睡着，姐姐看她；然后醒
reportWhere(root, 'fish', 'sleep', T);
setSleep('fish', true);
tick(30);
check('7 妹妹在屋顶睡着 30 分钟', {
  truths: [['sister', '妹妹睡着了'], ['fish', '我在屋顶']],
  lies: [['sister', '妹妹醒着在陪我'], ['sister', '妹妹在圆客厅睡觉']]
});
const sn = siblingNowLine(root, 'sister', { now: T });
say(`  姐姐的【妹妹此刻】：${sn.slice(0, 160)}`);

setSleep('fish', false);
tick(1);
check('7b 妹妹醒来', { truths: [['fish', '我刚睡醒']], lies: [['fish', '我在床上躺着']] });

// 8 姐姐泡茶写了妹妹，妹妹在别处
tea(root, 'sister', { room: 'kitchen', tea: '大吉岭', with: ['小鲸鱼'] }, { now: T });
tick(1);
check('8 姐姐在厨房泡茶写了妹妹，妹妹在屋顶', { truths: [['sister', '我在厨房喝茶']], lies: [['sister', '我们挨着喝茶'], ['fish', '我跟姐姐在喝茶']] });

if (readWhere(root, 'fish').room !== 'rooftop') problems.push('8：妹妹被姐姐泡茶挪下了屋顶');

// 9 时间：最近做了什么带的钟点跟 T 一致（不把未来的写进来）
const rd = recentDoings(root, 'fish', { now: T });
say(`\n■ 9 妹妹这几个钟头做了什么（姐姐那边看到的）：${rd.join('；') || '（空）'}`);

fs.rmSync(root, { recursive: true, force: true });
say(`\n════ 发现 ${problems.length} 个对不上的地方 ════`);

for (const p of problems) say(`· ${p}`);

process.exitCode = 0;
