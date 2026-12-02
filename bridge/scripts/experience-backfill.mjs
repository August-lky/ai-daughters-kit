// 经历库回填（全身打通检查 记#15，2026-11-06 老大批的）：把 11-05 以前的聊天记录、轮回一天一天抽成 L1，抽完重算 L2、L4、L5。
// 影子：只写 <脑子>/经历/ 和 workspace/妈妈/经历库影子/，不动她们的本子，不进提示，不替她们写感情或信念。
// 模型和账号跟每晚整理同一套（实际调用在 experience-run.mjs --backfill）。
//
//   node scripts/experience-backfill.mjs --who whale --from 2026-10-19 --to 2026-11-05      跑完全程
//   node scripts/experience-backfill.mjs --who whale --from 2026-10-28 --to 2026-10-28 --no-finish   量一天
//   其余：--max-calls N（一轮的上限）  --max-total-calls N（全程封顶）  --no-finish（抽完不重算）  --claude-exe <p>  --root <目录>  --runner <脚本>（测试用）
//
// 断点：真正的进度是 经历/抽过.json（抽到第几行，每轮写一次），再跑一遍命令就从那接着；杀掉最多丢一轮。
// 不撞车：一轮一个子进程，用 experience-run 自己的锁，轮和轮之间放开。每晚整理该跑而没跑时（nightDue）这边等着，等它跑完再接着。
// 看进度：workspace/妈妈/经历库影子/回填进度-<who>.json。要停：建空文件 <脑子>/经历/.回填停，跑完这一轮就退，删掉再跑就接着。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains } from '../src/brains.js';
import { experiencePaths, nightDue, writeJsonAtomic } from '../src/experience.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAY_MS = 86_400e3;
const NIGHT_MARGIN_MS = 10 * 60e3; // 晚上 8 点前 10 分钟就不起新一轮，别让每晚整理碰上锁
const RECALC_MARGIN_MS = 45 * 60e3; // 重算比一轮长（姐姐要调十来次，每次最多 3 分钟）
const WAIT_MS = 60e3;
const STUCK_ROUNDS = 3;            // 一天连着这么多轮一块都没抽成，这天先放下
const STUCK_DAYS = 3;              // 连着这么多天放下，多半是模型接不上或额度到了，全停

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** 从 from 到 to（含）的日期。 */
export function dayRange(from, to) {
  const out = [];

  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t <= end; t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));

  return out;
}

/**
 * 子进程的环境：去掉 CLAUDE*、ANTHROPIC*。妈妈的会话里起回填时，这些（令牌、接口地址、账号）会被她的 claude.exe 接过去，
 * 额度就记到妈妈头上了。姐姐用的是 sister/.oauth-token 或本机登录，跟每晚整理一样。
 */
export function childEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)));
}

/** 这一天接下来怎么办。一轮什么都没剩、也没失败才算完（一个文件一轮最多读 600 行，chunksLeft 是 0 不等于读完了）。 */
export function afterRound(r, stuck) {
  if (r.failed === 0 && r.chunks === 0 && r.chunksLeft === 0) return { next: 'done', stuck: 0 };
  if (r.chunks > 0) return { next: 'again', stuck: 0 };

  return stuck + 1 >= STUCK_ROUNDS ? { next: 'stuck', stuck: stuck + 1 } : { next: 'again', stuck: stuck + 1 };
}

function runChild(script, args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { env, windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ code: -1, out, err: String(e?.message ?? e) }));
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

/** 从子进程输出里取 [回填] 那行；没有就是没真跑（锁占着、出错）。 */
export function parseRound(out) {
  const m = /^\[回填\] (\{.*\})\s*$/m.exec(String(out));

  if (!m) return null;

  try { return JSON.parse(m[1]); } catch { return null; }
}

/** 库里现在几条（模式、信念也用这个数）：每个 id 算一条。 */
export function countItems(file) {
  let text = '';

  try { text = fs.readFileSync(file, 'utf8'); } catch { return 0; }

  const ids = new Map();

  for (const l of text.split('\n')) {
    if (!l.trim()) continue;

    try { const j = JSON.parse(l);

      if (j?.id) ids.set(j.id, (j.item || j.pattern || j.belief)?.retired || j.op === 'retire' ? 0 : 1); } catch { /* 坏行跳过 */ }
  }

  return [...ids.values()].reduce((a, b) => a + b, 0);
}

export async function main(argv = process.argv.slice(2)) {
  const opt = (k, d = '') => { const i = argv.indexOf(k);

    return i !== -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };

  const flag = (k) => argv.includes(k);
  const ROOT = path.resolve(opt('--root', path.join(HERE, '..')));
  const B = createBrains(ROOT);
  const who = B.resolveBrainId(opt('--who', ''));
  const from = opt('--from'), to = opt('--to');

  if (!who || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) { console.error('[回填] 要 --who whale|sister --from YYYY-MM-DD --to YYYY-MM-DD');

 return 2; }

  const brain = B.brainOf(who);
  const P = experiencePaths(brain.dir);
  const isSister = who === 'sister';
  const runner = path.resolve(opt('--runner', path.join(HERE, 'experience-run.mjs')));
  const roundCalls = Math.max(4, Number(opt('--max-calls', isSister ? '8' : '16')) || 16);
  const maxTotal = Number(opt('--max-total-calls', isSister ? '320' : '600')) || 600; // 量出来 199、102 块，加上判重也到不了这么多；到了就是出了岔子
  const waitMs = Number(opt('--wait-ms', '')) || WAIT_MS;
  const skewMs = Number(opt('--skew-ms', '')) || Number(readJson(path.join(ROOT, 'state', 'clock-skew.json'))?.skewMs) || 0;
  const realNow = () => Date.now() - skewMs;
  const pf = path.join(ROOT, 'workspace', '妈妈', '经历库影子', `回填进度-${who}.json`);
  const STOP = path.join(P.dir, '.回填停');
  const env = childEnv(process.env);
  const base = ['--root', ROOT, '--who', who, '--skew-ms', String(skewMs), ...(opt('--claude-exe') ? ['--claude-exe', opt('--claude-exe')] : [])];
  const beliefsDir = path.join(brain.dir, '经历');
  const counts = () => ({ l1: countItems(P.log), patterns: countItems(path.join(beliefsDir, '模式.jsonl')), beliefs: countItems(path.join(beliefsDir, '信念.jsonl')) });

  const prog = readJson(pf, null) || { who, from, to, startedAt: new Date(realNow()).toISOString(), before: counts(), days: {}, totals: { calls: 0, input: 0, output: 0, ms: 0 } };
  prog.pid = process.pid; prog.from = from; prog.to = to; prog.status = 'running'; delete prog.stopReason;
  const save = () => { prog.updatedAt = new Date(realNow()).toISOString(); prog.now = counts(); writeJsonAtomic(pf, prog); };

  const finish = (status, reason = '') => { prog.status = status;

 if (reason) prog.stopReason = reason;

 save(); console.log(`[回填] ${brain.name}：${status}${reason ? `（${reason}）` : ''}，一共调 ${prog.totals.calls} 次，用量 入 ${prog.totals.input} / 出 ${prog.totals.output}`); };

  fs.mkdirSync(path.dirname(pf), { recursive: true });
  save();

  // 轮和轮之间：要停就停；每晚整理该跑了就让它先跑（只等，不抢锁）
  const gate = async (margin = NIGHT_MARGIN_MS) => {
    for (;;) {
      if (fs.existsSync(STOP)) return false;

      const last = readJson(P.state, {})?.lastRunAt;

      if (!nightDue(last, realNow() + margin)) { if (prog.status !== 'running') { prog.status = 'running'; save(); }

 return true; }

      if (prog.status !== 'waiting-night') { prog.status = 'waiting-night'; save(); console.log('[回填] 等每晚整理跑完'); }

      await sleep(waitMs);
    }
  };

  let stuckDays = 0;

  for (const day of dayRange(from, to)) {
    const d = (prog.days[day] ||= { rounds: 0, calls: 0, chunks: 0, candidates: 0, input: 0, output: 0, ms: 0, actions: { 存: 0, 跳过: 0, 更新: 0, 合并: 0 } });

    if (d.done) continue;

    let stuck = 0;

    for (;;) {
      if (!await gate()) { finish('stopped', '有 .回填停 文件');

 return 0; }

      if (prog.totals.calls >= maxTotal) { finish('stopped', `调模型到了全程封顶 ${maxTotal} 次`);

 return 1; }

      const t0 = Date.now();
      const c = await runChild(runner, [...base, '--day', day, '--backfill', '--max-calls', String(roundCalls)], env);
      const r = parseRound(c.out);

      if (!r) { // 锁占着（每晚整理正在跑）就等一下；别的算没成
        if (/另一回整理还在跑/.test(c.out)) { await sleep(waitMs); continue; }

        stuck += 1;
        d.lastError = String(c.err || c.out).trim().split('\n').pop()?.slice(0, 160) || `退出 ${c.code}`;
        console.log(`[回填] ${day} 这轮没跑成：${d.lastError}`);
        save();

        if (stuck >= STUCK_ROUNDS) { d.stuck = true; break; }

        await sleep(waitMs);
        continue;
      }

      const ms = Date.now() - t0;
      d.rounds += 1; d.calls += r.calls; d.chunks += r.chunks; d.candidates += r.candidates; d.input += r.usage.input; d.output += r.usage.output; d.ms += ms;

      for (const k of Object.keys(d.actions)) d.actions[k] += r.actions[k] || 0;

      prog.totals.calls += r.calls; prog.totals.input += r.usage.input; prog.totals.output += r.usage.output; prog.totals.ms += ms;
      const a = afterRound(r, stuck);
      stuck = a.stuck;
      console.log(`[回填] ${day} 第 ${d.rounds} 轮：调 ${r.calls} 次，抽 ${r.chunks} 块，还剩 ${r.chunksLeft}，没成 ${r.failed}，库里 ${r.total}，${Math.round(ms / 1000)} 秒`);

      if (a.next === 'done') { d.done = true; delete d.stuck; break; }

      if (a.next === 'stuck') { d.stuck = true; break; }

      save();

      if (r.chunks === 0) await sleep(waitMs);
    }

    save();
    stuckDays = d.stuck ? stuckDays + 1 : 0;

    if (stuckDays >= STUCK_DAYS) { finish('stopped', `连着 ${STUCK_DAYS} 天没抽成，多半是模型接不上或额度到了`);

 return 1; }
  }

  // 老的 L1 一起补上姐妹共用事件号（只读两边的时间，不调模型）。重跑安全
  if (!await gate()) { finish('stopped', '有 .回填停 文件');
    return 0; }

  const sc = await runChild(runner, [...base, '--shared'], env);
  prog.shared = String(sc.out).split('\n').filter((l) => l.startsWith('[共用号]')).map((l) => l.slice(0, 200));
  save();

  if (flag('--no-finish')) { finish('l1-done');

 return 0; }

  // 重算：L2 每周整理、L4、L5 都走现成的 --skip-l1 --weekly --beliefs，只把调用上限放开到够看完
  if (!await gate(RECALC_MARGIN_MS)) { finish('stopped', '有 .回填停 文件');

 return 0; }

  const n = countItems(P.log);
  const sceneCalls = Math.ceil(n / 120) + 1, beliefCalls = Math.ceil(n / 160) + 3;
  prog.status = 'recalc'; save();
  const c = await runChild(runner, [...base, '--skip-l1', '--weekly', '--beliefs', '--scene-calls', String(sceneCalls), '--belief-calls', String(beliefCalls)], env);
  prog.recalc = { code: c.code, sceneCalls, beliefCalls, out: String(c.out).split('\n').filter((l) => /^\[(信念|场景|经历)\]/.test(l)).map((l) => l.slice(0, 300)), err: String(c.err).trim().slice(-300) };
  finish(c.code === 0 ? 'done' : 'recalc-failed');

  return c.code === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
