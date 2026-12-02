// 经历库回填的调度（scripts/experience-backfill.mjs）：用假的 experience-run，全在临时目录，不调模型。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterRound, childEnv, countItems, dayRange, parseRound } from './experience-backfill.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ok = (m) => console.log(`✅ ${m}`);
const DRIVER = path.join(HERE, 'experience-backfill.mjs');

// 假的 experience-run：照 <root>/script.json 按轮回答，每次把参数和环境记进 <root>/calls.jsonl
const FAKE = `import fs from 'node:fs';import path from 'node:path';
const a=process.argv.slice(2);const root=a[a.indexOf('--root')+1];const dir=path.join(root,'家','小鲸鱼','脑子','经历');
const calls=path.join(root,'calls.jsonl');const prev=fs.existsSync(calls)?fs.readFileSync(calls,'utf8').trim().split('\\n').filter(Boolean).length:0;
fs.appendFileSync(calls,JSON.stringify({a,claude:Object.keys(process.env).filter(k=>/^(CLAUDE|ANTHROPIC)/.test(k))})+'\\n');
const script=JSON.parse(fs.readFileSync(path.join(root,'script.json'),'utf8'));const s=script[Math.min(prev,script.length-1)];
if(s.setLast){fs.writeFileSync(path.join(dir,'抽过.json'),JSON.stringify({lastRunAt:s.setLast}))}
if(s.say)console.log(s.say);if(s.stop)fs.writeFileSync(path.join(dir,'.回填停'),'');
if(s.r)console.log('[回填] '+JSON.stringify({calls:1,chunks:0,chunksLeft:0,candidates:0,actions:{存:0,跳过:0,更新:0,合并:0},usage:{input:10,output:2},failed:0,total:0,...s.r}));
if(s.code)process.exitCode=s.code;`;

function setup(script, state = { lastRunAt: Date.now() }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'backfill-'));
  const dir = path.join(root, '家', '小鲸鱼', '脑子', '经历');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(root, 'config.json'), '{}');
  fs.writeFileSync(path.join(dir, '抽过.json'), JSON.stringify(state));
  fs.writeFileSync(path.join(root, 'script.json'), JSON.stringify(script));
  const runner = path.join(root, 'fake-run.mjs');
  fs.writeFileSync(runner, FAKE);
  const run = (...extra) => spawnSync(process.execPath, [DRIVER, '--root', root, '--runner', runner, '--who', 'whale', '--wait-ms', '20', ...extra], { encoding: 'utf8', env: { ...process.env, CLAUDE_TEST_TOKEN: 'x', ANTHROPIC_BASE_URL: 'http://x' } });
  const calls = () => fs.readFileSync(path.join(root, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const prog = () => JSON.parse(fs.readFileSync(path.join(root, 'workspace', '妈妈', '经历库影子', '回填进度-whale.json'), 'utf8'));

  return { root, dir, run, calls, prog };
}

const ONE = ['--from', '2026-10-20', '--to', '2026-10-21'];

{
  assert.deepEqual(dayRange('2026-10-30', '2026-11-02'), ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
  assert.deepEqual(childEnv({ CLAUDECODE: '1', CLAUDE_CODE_OAUTH_TOKEN: 'x', ANTHROPIC_BASE_URL: 'y', PATH: 'p', DEEPSEEK_API_KEY: 'k' }), { PATH: 'p', DEEPSEEK_API_KEY: 'k' });
  assert.equal(parseRound('[瞬间] x\n[回填] {"calls":3}\n[经历] y').calls, 3);
  assert.equal(parseRound('[经历] 另一回整理还在跑'), null);
  assert.deepEqual(afterRound({ failed: 0, chunks: 0, chunksLeft: 0 }, 2), { next: 'done', stuck: 0 });
  assert.deepEqual(afterRound({ failed: 1, chunks: 2, chunksLeft: 0 }, 2), { next: 'again', stuck: 0 }, '有进展就接着');
  assert.equal(afterRound({ failed: 1, chunks: 0, chunksLeft: 3 }, 2).next, 'stuck');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'backfill-')), 'x.jsonl');
  fs.writeFileSync(f, ['{"id":"a","op":"add","belief":{}}', '{"id":"b","op":"add","belief":{}}', '{"id":"b","op":"retire","belief":{"retired":true}}', '坏行'].join('\n'));
  assert.equal(countItems(f), 1, '退下的不算');
  assert.equal(countItems(`${f}.没有`), 0);
  ok('小函数：日期、去掉 CLAUDE 环境、读一轮、算没算完、数条数');
}
{
  const t = setup([{ r: { chunks: 3, chunksLeft: 2, calls: 5 } }, { r: { chunks: 2, chunksLeft: 0, calls: 3 } }, { r: { chunks: 0, calls: 0 } }, { r: { chunks: 0, calls: 0 } }]);
  const r = t.run(...ONE, '--no-finish');
  assert.equal(r.status, 0, r.stderr);
  const c = t.calls().filter((x) => !x.a.includes('--shared'));
  assert.equal(c.length, 4, '10-20 三轮（最后一轮空的才算完）、10-21 一轮');
  assert.ok(t.calls().at(-1).a.includes('--shared'), '抽完给老的 L1 补共用号');
  assert.ok(c.every((x) => x.claude.length === 0), '子进程拿不到 CLAUDE*、ANTHROPIC*');
  assert.ok(c.every((x) => x.a.includes('--backfill')), c[0].a.join(' '));
  assert.ok(!c.some((x) => x.a.includes('--night')));
  const p = t.prog();
  assert.equal(p.status, 'l1-done');
  assert.equal(p.days['2026-10-20'].calls, 8);
  assert.equal(p.days['2026-10-20'].chunks, 5);
  assert.equal(p.totals.input, 40);
  ok('跑一遍：一天跑到空才算完，用量记进进度文件，环境干净');
  // 再跑一遍不重复做完了的
  assert.equal(t.run(...ONE, '--no-finish').status, 0);
  assert.equal(t.calls().filter((x) => !x.a.includes('--shared')).length, 4, '做完的日子跳过');
  ok('断点：再跑一遍跳过做完的日子');
}
{
  const t = setup([{ r: { chunks: 1, chunksLeft: 5 }, stop: true }, { r: { chunks: 0 } }]);
  assert.equal(t.run(...ONE).status, 0);
  assert.equal(t.calls().length, 1, '有 .回填停 就不起下一轮');
  assert.equal(t.prog().status, 'stopped');
  fs.rmSync(path.join(t.dir, '.回填停'));
  assert.equal(t.run(...ONE, '--no-finish').status, 0);
  assert.equal(t.prog().status, 'l1-done', '删了接着跑');
  ok('要停：.回填停 跑完这轮就退，删掉接着');
}
{
  // 北京晚上 22 点、今晚没整理过：等，不抢；每晚整理跑完（lastRunAt 变了）再接着。这里用真的钟算偏差
  const skew = ((new Date(Date.now() + 8 * 3600e3).getUTCHours() - 22 + 24) % 24) * 3600e3 + 1000;
  const t = setup([{ r: { chunks: 0 } }], { lastRunAt: 1 });
  const stopper = setTimeout(() => {}, 0);
  clearTimeout(stopper);
  const child = spawnSync(process.execPath, ['-e', `
    const { spawn } = require('node:child_process');
    const fs = require('node:fs');
    const c = spawn(process.execPath, ${JSON.stringify([DRIVER, '--root', t.root, '--runner', path.join(t.root, 'fake-run.mjs'), '--who', 'whale', '--wait-ms', '50', '--skew-ms', String(skew), '--from', '2026-10-20', '--to', '2026-10-20', '--no-finish'])});
    setTimeout(() => {
      const prog = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(t.root, 'workspace', '妈妈', '经历库影子', '回填进度-whale.json'))}, 'utf8'));
      console.log('during', prog.status, fs.existsSync(${JSON.stringify(path.join(t.root, 'calls.jsonl'))}));
      fs.writeFileSync(${JSON.stringify(path.join(t.dir, '抽过.json'))}, JSON.stringify({ lastRunAt: Date.now() - ${skew} }));
    }, 1500);
    c.on('close', (code) => console.log('end', code));
  `], { encoding: 'utf8', timeout: 30_000 });
  assert.match(child.stdout, /during waiting-night false/, child.stdout + child.stderr);
  assert.match(child.stdout, /end 0/);
  assert.equal(t.prog().status, 'l1-done');
  assert.equal(t.calls().filter((x) => !x.a.includes('--shared')).length, 1);
  ok('不撞车：每晚整理该跑而没跑时只等，它跑完才接着');
}
{
  // 另一回整理占着锁：等一下再来，不算没成
  const t = setup([{ say: '[经历] 小鲸鱼：另一回整理还在跑' }, { r: { chunks: 0 } }]);
  assert.equal(t.run('--from', '2026-10-20', '--to', '2026-10-20', '--no-finish').status, 0);
  assert.equal(t.calls().filter((x) => !x.a.includes('--shared')).length, 2);
  assert.ok(t.prog().days['2026-10-20'].done);
  // 模型接不上：一天放下，连着三天全停，不白跑
  const t2 = setup([{ r: { chunks: 0, chunksLeft: 4, failed: 2 } }]);
  const r2 = t2.run('--from', '2026-10-20', '--to', '2026-10-30');
  assert.equal(r2.status, 1);
  assert.equal(t2.prog().status, 'stopped');
  assert.match(t2.prog().stopReason, /连着 3 天/);
  assert.equal(t2.calls().length, 9, '3 天，每天 3 轮');
  ok('锁占着等一下；模型接不上连着三天就全停');
}
{
  // 抽完重算：走 --skip-l1 --weekly --beliefs，调用上限按条数放开；封顶
  const t = setup([{ r: { chunks: 0 } }, { say: '[共用号] 小鲸鱼：x' }, { say: '[信念] 小鲸鱼：调 5 次，模式 9 条，信念 3 条' }]);
  const l = Array.from({ length: 500 }, (_, i) => JSON.stringify({ id: `e${i}`, op: 'add', item: {} })).join('\n');
  fs.writeFileSync(path.join(t.dir, '经历.jsonl'), l);
  assert.equal(t.run('--from', '2026-10-20', '--to', '2026-10-20').status, 0);
  const last = t.calls().at(-1).a;
  assert.ok(last.includes('--skip-l1') && last.includes('--weekly') && last.includes('--beliefs') && !last.includes('--backfill'), last.join(' '));
  assert.equal(last[last.indexOf('--belief-calls') + 1], String(Math.ceil(500 / 160) + 3));
  assert.equal(last[last.indexOf('--scene-calls') + 1], String(Math.ceil(500 / 120) + 1));
  const p = t.prog();
  assert.equal(p.status, 'done');
  assert.equal(p.before.l1, 500);
  assert.match(p.recalc.out.join(), /信念 3 条/);
  assert.match(p.shared.join(), /共用号/);
  // 真的 experience-run：--skip-l1、--shared 不给日期也不报「要 --day」（量回填时踩过）
  const real = path.join(HERE, 'experience-run.mjs');
  for (const f of ['--skip-l1', '--shared']) {
    const rr = spawnSync(process.execPath, [real, '--root', t.root, '--who', 'whale', f], { encoding: 'utf8', env: { ...process.env, DEEPSEEK_API_KEY: '' } });
    assert.doesNotMatch(rr.stderr, /要 --day/, f);
  }
  const t2 = setup([{ r: { chunks: 1, chunksLeft: 9, calls: 7 } }]);
  assert.equal(t2.run('--from', '2026-10-20', '--to', '2026-10-20', '--max-total-calls', '10').status, 1);
  assert.match(t2.prog().stopReason, /全程封顶/);
  assert.equal(t2.calls().length, 2);
  ok('抽完重算 L2、L4、L5，上限按条数放开；调用数到封顶就停');
}
console.log('\n回填调度：全部通过');
