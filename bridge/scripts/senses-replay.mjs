// 五感影子的离线重放（2026-11-06）：拿真实记录按时间顺序过一遍 senses-appraisal，看两份激素怎么动、喜好权重怎么变。
// 只读真的记录（逛的感想、抖音观看印象、听歌、鼻子、舌头、触碰、厨房日志、聊天记录、心情）；算出来的东西全写进临时目录，
// 不写她们的脑子、不写 state/、不进任何活路径。
//
//   node scripts/senses-replay.mjs [--who fish|sister] [--from 2026-11-04] [--to 2026-11-06] [--cats]
//     --cats：另把抖音里所有带「猫」的观看印象按时间过一遍，看「看·小猫」这类权重怎么走；再拿最近一条她说可爱的小猫视频做对照（原话 / 嫌弃），
//             找一条真实的她嫌 / 怕小猫的，没有就只用造的对照；最后造一段「连着嫌 10 次、再一直喜欢」看喜好怎么回头。
//     --report：把这次的输出写进 workspace/妈妈/五感影子/<--to 那天>.md 的「离线重放」一节（每小时的统计会保留这一节）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains } from '../src/brains.js';
import { createLv2State, lv2Levels, stepLv2 } from '../src/hormones-lv2.js';
import { step } from '../src/physio/core.js';
import { applyImpulses } from '../src/physio/shadow.js';
import { applyLiking, bjMinute, maskDigits, signed } from '../src/senses-appraisal.js';
import {
  REPLAY_MARK, createSensesShadow, stimFromDouyin, stimFromExplore, stimFromMusic, stimFromSmell, stimFromTaste, stimFromTouch, stimFromVoice,
} from '../src/senses-shadow.js';

const LINES = [];
const say = (...a) => { const l = a.join(' ');

 LINES.push(l); console.log(l); };
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`);

 return i > 0 ? process.argv[i + 1] : d; };
const MIN = 60e3;
const skew = Number(JSON.parse(fs.readFileSync(path.join(ROOT, 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0;
const today = bjMinute(Date.now() - skew).slice(0, 10);
const from = arg('from', bjMinute(Date.now() - skew - 2 * 86_400e3).slice(0, 10));
const to = arg('to', today);
const whos = arg('who') ? [arg('who')] : ['fish', 'sister'];
const DOUYIN = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'state', 'video-impressions.jsonl');
const readJl = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l, i) => { try { return { row: JSON.parse(l), line: i + 1 }; } catch { return null; } }).filter(Boolean); } catch { return []; } };
const dayOf = (hostMs) => bjMinute(hostMs - skew).slice(0, 10);
const HK = ['oxytocin', 'dopamine', 'serotonin', 'noradrenaline', 'adrenaline', 'cortisol'];
const HCN = { oxytocin: '催产素', dopamine: '多巴胺', serotonin: '血清素', noradrenaline: '去甲肾上腺素', adrenaline: '肾上腺素', cortisol: '皮质醇' };
const LV = ['satisfaction', 'security', 'stress', 'alert', 'curiosityImpulse', 'boredom'];
const LCN = { satisfaction: '满足', security: '被在乎', stress: '压力', alert: '警觉', curiosityImpulse: '好奇', boredom: '无聊' };
const r3 = (x) => Math.round(x * 1000) / 1000;

/** 身体核心：从她真的身体状态起，加 / 不加这一下，各走 20 分钟，取 13 种激素里 6 种在这 20 分钟里的最大差。 */
function physioDelta(body, imp, atReal) {
  if (!body) return null;

  const run = (b0) => { const out = []; let b = { ...b0, t: atReal - MIN };

 for (let i = 0; i < 20; i += 1) { b = step(b, { realMs: atReal + i * MIN, asleep: false }); out.push(b.h); }

 return out; };
  const a = run(body);
  const b = run(applyImpulses(body, [{ type: 'sense', imp }]));
  const d = {};

  for (const k of HK) d[k] = r3(Math.max(...a.map((h, i) => b[i][k] - h[k])));

  return d;
}

/** lv2：从一个干净的起点，加 / 不加这件事，30 分钟后的差。 */
function lv2Delta(ev, persona) {
  if (!ev) return null;

  const t = ev.at - skew;
  const s0 = createLv2State({ now: t - MIN, persona });
  const a = lv2Levels(stepLv2(s0, { now: t + 30 * MIN }).state);
  const b = lv2Levels(stepLv2(s0, { now: t + 30 * MIN, events: [{ ...ev, at: t }] }).state);
  const d = {};

  for (const k of LV) if (Math.abs(b[k] - a[k]) >= 0.002) d[k] = r3(b[k] - a[k]);

  return d;
}

function sourcesOf(who, brain) {
  const share = path.join(ROOT, '共享');
  const list = [
    [who === 'fish' ? path.join(ROOT, 'state', 'explore-impressions.jsonl') : path.join(brain.days, '逛过的.jsonl'), stimFromExplore],
    [who === 'fish' ? DOUYIN : null, stimFromDouyin],
    [path.join(ROOT, 'state', 'heard-music.jsonl'), (r) => stimFromMusic(r, who)],
    [path.join(share, '耳朵', `语音-${who}.jsonl`), stimFromVoice],
    [path.join(share, '鼻子', `闻-${who}.jsonl`), stimFromSmell],
    [path.join(share, '味道', `尝过-${who}.jsonl`), stimFromTaste],
    [path.join(share, '家', '触碰.jsonl'), (r) => stimFromTouch(r, who)],
  ];
  const out = [];

  for (const [file, fn] of list) {
    if (!file) continue;

    for (const { row, line } of readJl(file)) {
      const s = fn(row);

      if (!s || !Number.isFinite(s.at)) continue;

      s.refs = [{ file: path.basename(file), line }];
      out.push(s);
    }
  }

  return out.sort((a, b) => a.at - b.at);
}

function replay(who, stims, label) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'senses-replay-'));
  const sh = createSensesShadow({
    who, root: ROOT, stateDir: tmp, skewMs: () => skew, experience: false, report: false, likesFile: path.join(tmp, '喜好.jsonl'),
    douyinDir: null, getContext: () => ({}), onError: (e) => console.error('  出错：', e.message),
  });
  const body = JSON.parse(fs.readFileSync(path.join(ROOT, who === 'fish' ? 'state' : 'sister/state', `physio-${who}.json`), 'utf8')).body;
  const rows = [];

  for (const s of stims) {
    const ev = sh.handle({ ...s, queued: ['hear', 'smell', 'taste', 'touch'].includes(s.sense) && s.src !== 'explore' });
    const log = fs.readFileSync(sh.logFile, 'utf8').trim().split('\n');
    const row = JSON.parse(log.at(-1));
    rows.push({ row, ev, stim: s });
  }

  say(`\n### ${who === 'fish' ? '小鲸鱼' : '姐姐'}：${label}（${rows.length} 次）`);
  const by = {};

  for (const { row } of rows) { const b = (by[row.sense] ||= { n: 0, said: 0 });

 b.n += 1;

 if (Object.keys(row.feel).length > 0) b.said += 1; }

  say('各感官：', Object.entries(by).map(([k, b]) => `${{ see: '看', hear: '听', smell: '闻', taste: '尝', touch: '碰' }[k]} ${b.n} 次（说了感受 ${b.said}）`).join('，'));

  return { rows, likes: sh.likes(), body, tmp };
}

function show(who, x, title) {
  if (!x) { say(`- ${title}：这段时间没有`); return; }

  const { row, ev } = x;
  const body = x.body;
  const ph = physioDelta(body, row.physio, row.at - skew);
  const lv = lv2Delta(ev, who);
  say(`- ${title}：${row.bj} ${row.what}`);
  say(`    她说：${row.words?.length ? row.words.join('、') : '（没说感受）'}｜先天 ${JSON.stringify(row.innate)}｜评价 ${JSON.stringify(row.feel)}${Object.keys(row.learned || {}).length ? `｜练出来的 ${JSON.stringify(row.learned)}` : ''}｜喜好 ${signed(row.pref ?? 0)}（×${row.liking}） 熟了×${row.habit}`);
  say(`    身体核心 20 分钟内最多多出：${ph ? HK.filter((k) => Math.abs(ph[k]) >= 0.001).map((k) => `${HCN[k]} +${ph[k]}`).join('，') || '几乎不动' : '（没有身体状态）'}`);
  say(`    lv2 半小时后：${lv && Object.keys(lv).length ? Object.entries(lv).map(([k, v]) => `${LCN[k]} ${v > 0 ? '+' : ''}${v}`).join('，') : '不动'}`);

  if (row.likingChanges) say(`    喜好：${row.likingChanges.map((c) => `${c.key} ${signed(c.p0)}→${signed(c.p)}`).join('；')}`);
}

for (const who of whos) {
  const brain = createBrains(ROOT).brainOf(who === 'fish' ? 'whale' : 'sister');
  const all = sourcesOf(who, brain);
  const inDays = all.filter((s) => { const d = dayOf(s.at);

 return d >= from && d <= to; });
  const R = replay(who, inDays, `${from} ～ ${to}`);
  const pick = (fn) => { const hit = [...R.rows].reverse().find(fn);

 return hit ? { ...hit, body: R.body } : null; };
  show(who, pick((x) => x.row.sense === 'see' && /猫/.test(`${x.row.what} ${x.row.keys.join(' ')}`)) || pick((x) => x.row.sense === 'see' && Object.keys(x.row.feel).length > 0), '看（小猫或最近说了感受的一条）');
  const song = pick((x) => x.row.sense === 'hear' && x.row.src === 'music');

  if (song) show(who, song, '听（一首歌）');
  else {
    // 这几天没听歌：拿以前听过的歌按顺序过一遍
    const M = replay(who, all.filter((s) => s.src === 'music'), '以前听过的歌');
    const last = M.rows.at(-1);
    show(who, last && { ...last, body: M.body }, '听（一首歌，以前听的）');
    fs.rmSync(M.tmp, { recursive: true, force: true });
  }

  show(who, pick((x) => x.row.sense === 'hear' && x.row.src === 'voice'), '听（一段 QQ 语音）');
  show(who, pick((x) => x.row.sense === 'taste'), '尝（一顿饭）');
  const pat = pick((x) => x.row.sense === 'touch' && /摸头/.test(x.row.keys[0]));

  if (pat) show(who, pat, '碰（摸头）');
  else {
    // 这段时间没被摸头：拿最近一次真实的摸头单独过一遍（她之后的话、回抱、心情照常补）
    const lastPat = all.filter((s) => s.sense === 'touch' && /摸头/.test(s.keys[0])).at(-1);
    const P = lastPat ? replay(who, [lastPat], '最近一次摸头') : null;
    show(who, P && { ...P.rows[0], body: P.body }, '碰（摸头，最近一次）');

    if (P) fs.rmSync(P.tmp, { recursive: true, force: true });
  }
  show(who, pick((x) => x.row.sense === 'smell'), '闻');
  const NEG = ['yuck', 'scared', 'annoyed', 'sad', 'offended'];
  const negSum = (f) => NEG.reduce((a, k) => a + (f[k] || 0), 0);
  show(who, pick((x) => negSum(x.row.feel) > 0.3 && negSum(x.row.feel) > Object.entries(x.row.feel).filter(([k]) => !NEG.includes(k)).reduce((a, [, v]) => a + v, 0)), '负面的一条（她自己说的）');
  const moves = Object.entries(R.likes).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 10);
  say(`  喜好（-1～+1，从 0 起，这段时间练出来的，绝对值前 10）：${moves.map(([k, w]) => `${k} ${signed(w)}`).join('；') || '没有变的'}`);

  if (process.argv.includes('--cats') && who === 'fish') {
    const cats = all.filter((s) => s.src === 'douyin' && /猫/.test(`${s.what} ${s.keys.join(' ')} ${s.said}`));
    const C = replay(who, cats, '抖音里所有带「猫」的观看印象');
    const first = C.rows.find((x) => Object.keys(x.row.feel).length > 0);
    const last = [...C.rows].reverse().find((x) => Object.keys(x.row.feel).length > 0);
    const NEGC = ['yuck', 'scared', 'annoyed', 'sad', 'offended'];
    const negOf = (f) => NEGC.reduce((a, k) => a + (f[k] || 0), 0);
    const posOf = (f) => Object.entries(f).filter(([k]) => !NEGC.includes(k)).reduce((a, [, v]) => a + v, 0);
    const realNeg = [...C.rows].reverse().find((x) => negOf(x.row.feel) > 0.3 && negOf(x.row.feel) > posOf(x.row.feel));
    show(who, first && { ...first, body: C.body }, '第一次说了感受的小猫');
    show(who, last && { ...last, body: C.body }, '最后一次说了感受的小猫');
    show(who, realNeg && { ...realNeg, body: C.body }, '真实的：她对小猫视频是负面的一条');
    say(`  练完以后：${Object.entries(C.likes).filter(([k]) => /猫/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, w]) => `${k} ${signed(w)}`).join('；')}`);
    // 同一个真实的小猫视频，假如她说的是「嫌弃」：换掉她的话，其余照旧，从同样的起点各跑一遍
    const base = (last || first)?.stim;

    if (base) {
      const mirror = (said, label) => { const M = replay(who, [{ ...base, said, liked: null, action: '' }], label); show(who, { ...M.rows[0], body: M.body }, label); fs.rmSync(M.tmp, { recursive: true, force: true }); };
      mirror(base.said, '对照 A：最近一条说可爱的小猫，她的原话');
      mirror('嫌弃，看着就烦，不想看', '对照 B（造的）：同一个视频，换成「嫌弃，看着就烦，不想看」');
    }

    // 造的：同一类（看·小猫）连着嫌 10 次，再一直喜欢，喜好怎么回头
    const likes = {};
    const path_ = [];

    for (let i = 0; i < 10; i += 1) { applyLiking(likes, ['看·小猫'], { signal: -1 }); path_.push(likes['看·小猫']); }

    let n = 0;

    while (n < 30) { applyLiking(likes, ['看·小猫'], { signal: 1 }); n += 1; path_.push(likes['看·小猫']);

 if (n >= 3 && likes['看·小猫'] > 0.2) break; }

    say(`- 造的训练：「看·小猫」连着嫌 10 次 → ${signed(path_[9])}；再喜欢 1 次 → ${signed(path_[10])}；一直喜欢，第 ${path_.findIndex((p, i) => i >= 10 && p > 0) - 9} 次翻成正的，第 ${n} 次到 ${signed(path_.at(-1))}`);
    say(`    途中：${path_.map((p) => signed(p)).join(' → ')}`);
  }

  fs.rmSync(R.tmp, { recursive: true, force: true });
}

if (process.argv.includes('--report')) {
  const file = path.join(ROOT, 'workspace', '妈妈', '五感影子', `${to}.md`);
  let head = '';

  try {
    const old = fs.readFileSync(file, 'utf8');
    const i = old.indexOf(REPLAY_MARK);
    head = (i >= 0 ? old.slice(0, i) : old).trimEnd();
  } catch { head = `# 五感影子 ${to}\n\n（还没上线，前面每小时的统计要等重启后才有。）`; }

  const body = maskDigits(LINES.join('\n').replaceAll(ROOT, '').replaceAll(os.homedir(), '~')).trim();
  const md = [
    head, '', REPLAY_MARK, `## 离线重放（${from} ～ ${to}，真实记录；算出来的只在临时目录，没写她们的脑子）`, '',
    '规矩：先天层只认物理性质；正是负全由她自己的话定；喜好 -1～+1 对称、能翻回来。标「造的」是对照，不是真发生的。', '',
    '```', body, '```', '',
  ].join('\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, md);
  console.log(`\n写进了 workspace/妈妈/五感影子/${to}.md`);
}
