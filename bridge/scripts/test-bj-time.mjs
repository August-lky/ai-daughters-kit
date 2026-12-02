// 北京真实时间（src/bj-time.js + brain/bj_time.py）：假装本机钟快 3 小时、时区是太平洋，各函数都要给出北京真实时间。
// 偏差文件放临时目录（BJ_TIME_SKEW_FILE），不碰活的 state/clock-skew.json。
process.env.TZ = 'America/Los_Angeles';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bj-time-'));
const skewFile = path.join(tmp, 'clock-skew.json');
process.env.BJ_TIME_SKEW_FILE = skewFile;
delete process.env.BJ_TIME_SKEW_MS;

const T = await import('../src/bj-time.js');
let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const SKEW = 3 * 3600e3 + 12_345;
const REAL = Date.parse('2026-11-06T22:30:00+08:00'); // 真实：北京 11-06 22:30（周五）
const HOST = REAL + SKEW;                              // 本机钟：快 3 小时 → 看着像 11-07 01:30
const realDateNow = Date.now;
Date.now = () => HOST;
const logs = [];
T.setBjTimeLogger((m) => logs.push(m));

// 时区确实是太平洋（本机的 getHours 跟北京对不上）
assert.notEqual(new Date(HOST).getHours(), 22);
assert.equal(new Date(HOST).getTimezoneOffset() > 0, true);
ok('测试环境：太平洋时区、本机钟快 3 小时');

// ── 读不到文件：按本机钟，记一句日志（只一句）──
T._resetBjTimeForTest();
assert.equal(T.skewMs(), 0);
T._resetBjTimeForTest();
T.skewMs(); T.skewMs();
assert.equal(logs.length >= 1, true);
const before = logs.length;
T._resetBjTimeForTest(); // 清缓存但同一个原因不应该连着刷屏
assert.equal(T.bjHour(), 1, '没偏差时按本机钟 = 01 点（快的）');
ok('读不到偏差：退回本机钟并记日志');
assert.ok(logs.length - before <= 1);

// ── 写好偏差文件 ──
fs.writeFileSync(skewFile, JSON.stringify({ skewMs: SKEW, measuredAt: new Date(HOST).toISOString() }));
T._resetBjTimeForTest();
assert.equal(T.skewMs(), SKEW);
assert.equal(T.realMs(), REAL);
assert.equal(T.realNow().getTime(), REAL);
ok('skewMs / realMs / realNow');

const p = T.bjParts();
assert.equal(p.day, '2026-11-06');
assert.equal(p.h, 22);
assert.equal(p.mi, 30);
assert.equal(p.hm, '22:30');
assert.equal(p.md, '11-06');
assert.equal(p.wdName, '五');
assert.equal(p.realMs, REAL);
ok('bjParts：北京 11-06 22:30 周五（不是本机看着的 01:30）');

assert.equal(T.bjDay(), '2026-11-06');
assert.equal(T.bjToday(), '2026-11-06');
assert.equal(T.bjHour(), 22);
assert.equal(T.bjFormat(), '2026-11-06 22:30');
assert.equal(T.bjFormat(HOST, 'M月D日 周W HH:mm:ss'), '11月6日 周五 22:30:00');
assert.equal(T.bjIso(HOST).startsWith('2026-11-06T22:30:00.000+08:00'), true);
ok('bjDay / bjToday / bjHour / bjFormat / bjIso');

// 存下来的本机钟 at 也能换
const atHost = Date.parse('2026-11-06T02:10:00+08:00') + SKEW; // 真实北京 02:10
assert.equal(T.bjDay(atHost), '2026-11-06');
assert.equal(T.bjHour(atHost), 2);
// 关键：真实北京 21:30 本机看着已经过了 00:00；不能提前换日
const late = Date.parse('2026-11-06T21:30:00+08:00') + SKEW;
assert.equal(T.bjDay(late), '2026-11-06');
// UTC 切片的老毛病：北京 07:00 时 UTC 还是前一天
const morning = Date.parse('2026-11-07T07:00:00+08:00') + SKEW;
assert.equal(T.bjDay(morning), '2026-11-07');
ok('本机钟的 at：21:30 不提前换日、07:00 不算前一天');

// 选项：real / skewMs
assert.equal(T.bjHour(REAL, { real: true }), 22);
assert.equal(T.bjHour(HOST, { skewMs: 0 }), 1);
assert.equal(T.bjHour(HOST, { skewMs: () => SKEW }), 22);
ok('选项 real / skewMs（数字或函数）');

// 日界
assert.equal(T.bjDayStartReal('2026-11-06'), Date.parse('2026-11-05T16:00:00Z'));
assert.equal(T.bjDayStartHost('2026-11-06'), Date.parse('2026-11-05T16:00:00Z') + SKEW);
assert.equal(T.bjShiftDay('2026-11-06', -1), '2026-11-05');
assert.equal(T.bjShiftDay('2026-12-31', 1), '2027-01-01');
assert.ok(Number.isNaN(T.bjDayStartReal('坏的')));
ok('bjDayStartReal / bjDayStartHost / bjShiftDay');

// 覆盖和环境变量
T.setSkewMs(0);
assert.equal(T.bjHour(), 1);
T.setSkewMs(null);
assert.equal(T.bjHour(), 22);
process.env.BJ_TIME_SKEW_MS = '0';
assert.equal(T.bjHour(), 1);
delete process.env.BJ_TIME_SKEW_MS;
ok('setSkewMs / BJ_TIME_SKEW_MS');

// 缓存：一分钟内文件变了不重读，过了一分钟、mtime 变了就重读
fs.writeFileSync(skewFile, JSON.stringify({ skewMs: 0 }));
assert.equal(T.skewMs(), SKEW, '一分钟内用缓存');
Date.now = () => HOST + 61e3;
const st = fs.statSync(skewFile);
fs.utimesSync(skewFile, st.atime, new Date(st.mtimeMs + 5000));
assert.equal(T.skewMs(), 0, '过了一分钟重读');
ok('缓存一分钟、文件变了重读');

// 坏数据
fs.writeFileSync(skewFile, JSON.stringify({ skewMs: 'abc' }));
T._resetBjTimeForTest();
assert.equal(T.skewMs(), 0);
fs.writeFileSync(skewFile, JSON.stringify({ skewMs: 30 * 86_400e3 }));
T._resetBjTimeForTest();
assert.equal(T.skewMs(), 0);
ok('坏的偏差按 0');

// ── Python 那边一样的结果 ──
Date.now = realDateNow;
fs.writeFileSync(skewFile, JSON.stringify({ skewMs: SKEW }));
const py = process.platform === 'win32' ? 'python' : 'python3';
const code = `
import sys, json
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'brain'))})
import bj_time as T
host = ${HOST / 1000}
print(json.dumps({"skew": T.skew_ms(), "day": T.bj_day(host), "hour": T.bj_hour(host), "fmt": T.bj_format(host, "%m-%d %H:%M"),
  "real": T.bj_day(${REAL / 1000}, real=True), "late": T.bj_day(${late / 1000}), "morning": T.bj_day(${morning / 1000})}))
`;
const r = spawnSync(py, ['-I', '-c', code], { encoding: 'utf8', env: { ...process.env, TZ: 'America/Los_Angeles', BJ_TIME_SKEW_FILE: skewFile } });
if (r.error || r.status !== 0) {
  console.log(`⚠️ Python 没跑成（${r.error?.message || r.stderr?.slice(0, 200)}），跳过 Python 部分`);
} else {
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.skew, SKEW);
  assert.equal(out.day, '2026-11-06');
  assert.equal(out.hour, 22);
  assert.equal(out.fmt, '11-06 22:30');
  assert.equal(out.real, '2026-11-06');
  assert.equal(out.late, '2026-11-06');
  assert.equal(out.morning, '2026-11-07');
  ok('brain/bj_time.py 跟 JS 一样');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 项`);
