// 最近 30 天网上在聊什么（2026-11-25 老大：「给姐妹俩都装上 last30days-skill，有时候我会直接问她们 AI 热点新闻啥的」）。
//
// 引擎是开源的 last30days（github.com/mvanhorn/last30days-skill，MIT，固定在 v4.6.0），
// 克隆在 vendor/last30days。它本来是个要跑 python 脚本的 skill，可姐妹俩在 QQ 里都不能跑命令，
// 所以照它自带的 MCP 版（mcp/internal/tools/research.go）同样的参数，包成 web-search-safe 里的一件只读工具：
//   --research-only            话题只当搜索词，「setup」之类的字不会变成管理命令
//   --no-browser-cookies       不读本机任何浏览器的 cookie（X、Reddit 登录态都不碰）
//   --save-dir "" + --no-research-persistence   不存报告、不写缓存和数据库
//   话题放在 `--` 后面          以 - 开头的话题不会被当成参数
// 不配任何密钥：Reddit、Hacker News、Polymarket、GitHub、网页这几路免费的够用；X、YouTube、TikTok 不开。
// 一次只跑一个（姐妹俩同时问就排队），最多 3 分钟。
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ENGINE_REL = path.join('vendor', 'last30days', 'skills', 'last30days', 'scripts', 'last30days.py');
const MAX_OUT = 12_000;
const TIMEOUT_MS = 180_000;

let queue = Promise.resolve();

/** 话题清洗：去控制字符和 CQ 码，压空白，最长 120 字。 */
export function cleanTopic(raw) {
  return String(raw ?? '')
    .replaceAll(/\[CQ:[^\]]*\]/g, ' ')
    .replaceAll(/[\u0000-\u001F\u007F]/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

/** 拼给引擎的参数（单独导出给测试看：cookie、存盘、话题位置这几条不能丢）。 */
export function engineArgs(enginePath, topic, { days = 30, deep = false } = {}) {
  const d = Math.min(30, Math.max(1, Math.round(Number(days) || 30)));

  return [
    '-I', enginePath,
    '--research-only', '--emit=compact',
    '--save-dir', '', '--no-research-persistence',
    '--no-browser-cookies',
    ...(deep ? [] : ['--quick']),
    '--days', String(d),
    '--', topic,
  ];
}

/** 引擎输出瘦身：去掉它给 skill 用的 HTML 注释，超长截断（省她的上下文）。 */
export function trimReport(text) {
  let s = String(text ?? '')
    .replaceAll(/<!--[\s\S]*?-->/g, '')
    // 「没给 --plan 所以是降级跑」那段是写给宿主模型看的操作说明，她用不上，还像指令
    .replace(/\n## DEGRADED RUN WARNING[\s\S]*?(?=\n## |\n# |$)/, '\n')
    .replaceAll(/\n{3,}/g, '\n\n').trim();

  if (s.length > MAX_OUT) s = `${s.slice(0, MAX_OUT)}\n\n…（后面还有，截掉了）`;

  return s;
}

/** 引擎 stderr 里有用的那几行（各来源多少条、缺哪路），给她一句知道这回查得全不全。 */
function coverageNote(stderr) {
  const lines = String(stderr ?? '').split(/\r?\n/);
  const done = lines.find((l) => l.includes('Research complete'));

  return done ? done.replace(/^[^A-Z]*/i, '').trim() : '';
}

export function last30days(rawTopic, { root, days = 30, deep = false, python = process.env.LAST30DAYS_PYTHON || 'python' } = {}) {
  const topic = cleanTopic(rawTopic);

  if (!topic) return Promise.reject(new Error('话题是空的'));

  const enginePath = path.join(root, ENGINE_REL);

  if (!fs.existsSync(enginePath)) return Promise.reject(new Error('last30days 引擎没装（vendor/last30days 不在）'));

  const run = () => new Promise((resolve, reject) => {
    execFile(python, engineArgs(enginePath, topic, { days, deep }), {
      timeout: TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      cwd: path.dirname(enginePath),
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        // 跟它自带 MCP 版一样：不要招聘、专利那两段，不要写报告的清单
        LAST30DAYS_ALLOW_ENGINE_PLAN: '1',
        LAST30DAYS_NO_JOBS_DIGEST: '1',
        LAST30DAYS_NO_PATENT_DIGEST: '1',
        LAST30DAYS_NO_REPORT_CHECKLIST: '1',
        FROM_BROWSER: 'off',
        BROWSER_CONSENT: 'false',
      },
    }, (err, stdout, stderr) => {
      const report = trimReport(stdout);

      if (err && !report) {
        reject(new Error(err.killed ? '查太久了（超过 3 分钟），换个具体点的话题再试' : `引擎出错：${String(stderr || err.message).trim().split(/\r?\n/).slice(-3).join(' ')}`));
        return;
      }
      resolve({ topic, days: Math.min(30, Math.max(1, Math.round(Number(days) || 30))), coverage: coverageNote(stderr), report });
    });
  });
  const p = queue.then(run, run);
  queue = p.catch(() => {});

  return p;
}
