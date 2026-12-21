// 经历库（分层记忆 L1，影子）一晚的整理：从原话里抽经历、判重、写进 <脑子>/经历/，统计写进 workspace/妈妈/经历库影子/<日期>.md。
// 逻辑在 src/experience.js；这里只管：谁、哪几天、用哪个模型、调几次、报告写哪。
//
//   node scripts/experience-run.mjs --who whale --day 2026-11-05          手动跑某一天（也可以 --day a,b）
//   node scripts/experience-run.mjs --who sister --night --claude-exe <p>  睡下时桥接 / 姐姐起的：不到晚上、今晚跑过了就直接退
//   其余：--max-calls N（每晚调模型的上限）  --dry（只看不写库）  --no-embed（不用向量）  --skew-ms N（本机钟比北京快多少）
//   --backfill：回填老日子一轮（记#15，scripts/experience-backfill.mjs 起的）：只跑 L1，不算「今晚整理过了」，判重不设上限，最后打一行 [回填] {…}
//   --shared：只给 L1 补姐妹共用事件号（记#21，不调模型），每晚也跑
//   --scene-calls N、--belief-calls N：回填完重算时放开 L2、L4/L5 的调用上限（默认 3、4，经历一多只够看前面几百条）
//
// 模型：小鲸鱼 DeepSeek flash（.env 的 DEEPSEEK_API_KEY）；姐姐她自己账号的 Haiku（她的 claude.exe + sister/.oauth-token，跟她的「心」一样）。
// config.json（姐姐是 sister/config.json）的 experience：{ enabled, model, maxCalls }；enabled=false 就不跑。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains, dshSessionsDirFor } from '../src/brains.js';
import { bjDay, bjHour, experiencePaths, mergeDayStats, nightDue, renderDayReport, runNight } from '../src/experience.js';
import { renderScenesReport, runScenes } from '../src/experience-scenes.js';
import { defaultGateInputs, renderGateReport, runGate } from '../src/experience-gate.js';
import { beliefGateInput, renderBeliefsReport, runBeliefs } from '../src/experience-beliefs.js';
import { claudeProjectSlug, loadSisterTurns, loadWhaleTurns, readJsonl, renderCarryReport, runCarry, summarize, TOKENS_PER_CHAR } from '../src/experience-carry.js';
import { careSources, renderCareSection, runCareLine } from '../src/care-line.js';
import { beliefAliases } from '../src/experience-people.js'; // 2026-11-06 记#7 人名对照表
import { assignShared } from '../src/experience-shared.js'; // 2026-11-06 记#21 姐妹共用事件号
import { runSoulNight, writeSoulReport } from '../src/soul-report.js'; // 2026-11-06 灵魂后几层影子：L0、L2、L6、出生和启动
import { updateMonthLog } from '../src/month-log.js';
import { runForesee } from '../src/foresee-shadow.js';
import { runMoments } from './moments-run.mjs'; // 2026-11-05 从聊天记录抽瞬间（两人同一套）

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d = '') => {
  const i = argv.indexOf(k);
  return i !== -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};

const flag = (k) => argv.includes(k);
const ROOT = path.resolve(opt('--root', path.join(HERE, '..')));
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
// 信念里的名字归一（只为了数次数，不改她们怎么叫）：别名在 src/experience-people.json，跟对照表同一份
const BELIEF_ALIASES = { whale: beliefAliases('whale'), sister: beliefAliases('sister') };
/** 灵魂盘点里「替她们定了感情」的那些句子（workspace/妈妈/经历库影子/卡上替她们定的句子.json），只进信念对照那一步。 */
const cardLinesFor = (w) => (readJson(path.join(ROOT, 'workspace', '妈妈', '经历库影子', '卡上替她们定的句子.json'))?.lines || []).filter((l) => l.who === w || l.who === 'both');

const parseEnv = (text) => Object.fromEntries(String(text).split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replaceAll(/^["']|["']$/g, '')]));

const B = createBrains(ROOT);
const who = B.resolveBrainId(opt('--who', 'whale'));

if (!who) { console.error(`[经历] --who 只认 ${B.BRAIN_IDS.join(' / ')}`); process.exit(2); }

const brain = B.brainOf(who);
const isSister = who === 'sister';
// 2026-12-16 白珑（三妹，GPT）：她的配置是 sanmei/config.json，模型走 Codex（askCodexOnce，不留会话）。下面姐妹俩专有的几样（瞬间、激素对照、
// 带记忆、共用号、预测）她不跑；经历库 L1～L5、判定门、记忆整合、月志、灵魂后几层她都跑，写进她自己的脑子目录
const isSanmei = who === 'sanmei';
const cfg = readJson(path.join(ROOT, isSister ? 'sister/config.json' : isSanmei ? 'sanmei/config.json' : 'config.json')) || {};
const ec = cfg.experience || {};

// 2026-11-05 老大：姐姐的瞬间只有 7 条——睡下时顺手从昨天、今天的聊天记录里抽瞬间（scripts/moments-run.mjs，两人同一套）。
// 跟经历库开不开、今晚整理过没有都无关（抽过的文件没变就跳过，很快）；出错只记一行，不影响下面
if (flag('--night') && !isSanmei) {
  try { const r = runMoments(ROOT, who, { night: true }); console.log(`[瞬间] ${brain.name}：新加 ${r.appended} 条（看了 ${r.files} 个文件${r.full ? `，${r.full} 条因为那个会话满了没加` : ''}）`); } catch (e) { console.log(`[瞬间] ${brain.name}：这回没抽成（${e?.message || e}）`); }
}

if (ec.enabled === false) { console.log(`[经历] ${brain.name}：config 里关了`); process.exit(0); }

// 2026-11-06：不给 --skew-ms 就读 <root>/state/clock-skew.json（原来默认 0，手动跑 --night 时「晚上」「哪天」都快 3 小时）
const skewMs = Number(opt('--skew-ms', '')) || (() => { try { return Number(JSON.parse(fs.readFileSync(path.join(ROOT, 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0; } catch { return 0; } })();
const realNow = () => Date.now() - skewMs;
const P = experiencePaths(brain.dir);
const state = readJson(P.state) || {};
let days = opt('--day').split(',').map((s) => s.trim()).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s));

if (flag('--night')) {
  if (!nightDue(state.lastRunAt, realNow())) { console.log(`[经历] ${brain.name}：还不到晚上，或今晚已经整理过了`); process.exit(0); }

  days = [bjDay(realNow() - 86_400e3), bjDay(realNow())];
  if (!isSanmei) try { const { runHormoneCompare } = await import('./hormone-compare.mjs'); for (const d of days) console.log(`[激素对照] ${runHormoneCompare(ROOT, d, { dry: flag('--dry'), skewMs }).file}`); } catch (e) { console.error(`[激素对照] 没算成：${e?.message ?? e}`); }
}

if ((flag('--soul') || flag('--shared') || flag('--skip-l1') || flag('--consolidate')) && days.length === 0) days = [bjDay(realNow())]; // 只跑灵魂后几层、只补号、只重算，不用给日期

if (days.length === 0) { console.error('[经历] 要 --day YYYY-MM-DD 或 --night'); process.exit(2); }

const reportDay = flag('--night') && bjHour(realNow()) < 10 ? days[0] : days.at(-1);

// 一次只跑一个（桥接睡下起的、妈妈手动起的撞上了）
const LOCK = path.join(P.dir, '.在整理');
fs.mkdirSync(P.dir, { recursive: true });

try {
  const st = fs.statSync(LOCK);

  if (Date.now() - st.mtimeMs < 30 * 60e3) { console.log(`[经历] ${brain.name}：另一回整理还在跑`); process.exit(0); }
} catch { /* 没在跑 */ }

fs.writeFileSync(LOCK, String(process.pid));
const unlock = () => { try { fs.rmSync(LOCK, { force: true }); } catch { /* 下回 30 分钟后自己失效 */ } };

// ── 模型 ──
function deepseekChat(model) {
  let env = {};

  try { env = parseEnv(fs.readFileSync(path.join(ROOT, '.env'), 'utf8')); } catch { env = {}; }

  const apiKey = String(process.env.DEEPSEEK_API_KEY || env.DEEPSEEK_API_KEY || '').trim();
  const baseUrl = String(process.env.DEEPSEEK_BASE_URL || env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').trim().replace(/\/+$/, '');

  if (!apiKey) throw new Error('没有 DeepSeek 密钥（.env）');
  if (!/^https:\/\//.test(baseUrl)) throw new Error('模型接口地址必须是 https');

  return async (system, user) => {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120_000),
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], thinking: { type: 'disabled' }, stream: false, max_tokens: 2500, response_format: { type: 'json_object' } })
    });

    if (!res.ok) throw new Error(`模型请求失败（HTTP ${res.status}）`);

    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content ?? '');
    const j = (/\{[\s\S]*\}/.exec(text) || [])[0];

    if (!j) throw new Error('模型没按 JSON 回答');

    return { data: JSON.parse(j), usage: { input: data?.usage?.prompt_tokens, output: data?.usage?.completion_tokens } };
  };
}

/** 2026-12-16 白珑：Codex 不留会话问一次，回话里捡 JSON（跟 deepseekChat 一样返回 { data, usage }）。 */
async function sanmeiChat(model) {
  const { askCodexOnce, findCodexExe } = await import('../sanmei/codex-engine.mjs');
  const exe = opt('--codex-exe') || findCodexExe(cfg.codexExe);

  if (!exe) throw new Error('找不到 Codex');

  return async (system, user) => {
    const r = await askCodexOnce({ exe, prompt: `${user}\n\n（只回一个 JSON 对象，不要别的字。）`, system, workDir: path.join(ROOT, 'sanmei', 'state', 'work-helper'), model, effort: cfg.helperEffort || cfg.effort || 'medium', timeoutMs: 180e3 });

    if (!r.ok) throw new Error(r.error || 'Codex 没回话');

    const j = (/\{[\s\S]*\}/.exec(r.text) || [])[0];

    if (!j) throw new Error('模型没按 JSON 回答');

    return { data: JSON.parse(j), usage: { input: r.usage?.input_tokens, output: r.usage?.output_tokens } };
  };
}

/** 2026-12-16 白珑的聊天记录在 state/chat.jsonl：夜里先整理成 md（state/chatlog-md），经历库和记忆服务都从那里读。 */
async function sanmeiChatMd() {
  const { writeChatLogMd, sanmeiChatLabelOf } = await import('../sister/qq-mcp-who.mjs');
  const n = writeChatLogMd({ file: path.join(ROOT, 'sanmei', 'state', 'chat.jsonl'), outDir: brain.chatLogs, selfId: String(cfg.selfQQ ?? ''), mdDir: path.join(ROOT, 'sanmei', '聊天记录'),
    labelOf: sanmeiChatLabelOf({ ownerQQ: String(cfg.ownerQQ ?? ''), sisterQQ: String(cfg.sisterQQ ?? ''), fishQQ: String(cfg.fishQQ ?? '') }) });
  console.log(`[经历] ${brain.name}：聊天记录整理了 ${n} 个文件`);
}

const modelChat = (m) => (isSister ? sisterChat(m) : isSanmei ? sanmeiChat(m) : deepseekChat(m));
const selfNamesOf = () => (isSister ? ['姐姐', '克劳德姐姐'] : isSanmei ? ['我', '白珑', '三妹'] : [brain.name]);

async function sisterChat(model) {
  let exe = opt('--claude-exe');

  if (!exe) exe = cfg.claudeExe && cfg.claudeExe !== 'auto' ? cfg.claudeExe : (await import('../sister/sister.mjs')).findClaudeExe();
  if (!exe || !fs.existsSync(exe)) throw new Error('找不到姐姐的 claude.exe');

  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;

  if (cfg.proxy) Object.assign(env, { HTTPS_PROXY: cfg.proxy, HTTP_PROXY: cfg.proxy, NO_PROXY: 'localhost,127.0.0.1,::1' });

  try { const tok = fs.readFileSync(path.join(ROOT, 'sister', '.oauth-token'), 'utf8').trim();

 if (tok) env.CLAUDE_CODE_OAUTH_TOKEN = tok; } catch { /* 用本机登录 */ }

  const { makeClaudeJsonChat } = await import('../sister/explore-bg.mjs');
  const chat = makeClaudeJsonChat({ exe, env, cwd: brain.home, model, timeoutMs: 180e3 });

  return (system, user) => chat(system, user);
}

// ── 向量：brain/embed_cli.py（跟记忆服务同一个模型，单独进程） ──
function embed(texts) {
  return new Promise((resolve, reject) => {
    const child = spawn('python', [path.join(ROOT, 'brain', 'embed_cli.py')], { cwd: path.join(ROOT, 'brain'), windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
    let out = '', err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已经退了 */ }

 reject(new Error('算向量超过 3 分钟')); }, 180e3);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);

      if (code !== 0) { reject(new Error(`embed_cli 退出 ${code}：${err.slice(-160)}`));

 return; }

      try { const v = JSON.parse(out);

 if (!Array.isArray(v) || v.length !== texts.length) throw new Error('向量条数对不上');

 resolve(v); } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify(texts));
  });
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const sources = [
  { dir: brain.chatLogs, kind: 'chat', relBase: rel(brain.chatLogs) },
  { dir: brain.pastLivesDir, kind: 'life', relBase: rel(brain.pastLivesDir) }
];
const model = ec.model || (isSister ? 'claude-haiku-5-5' : isSanmei ? cfg.helperModel || cfg.model || 'gpt-6.3-astra' : 'deepseek-flash');
const maxCalls = Math.max(2, Number(opt('--max-calls', String(ec.maxCalls || (isSister ? 12 : 16)))) || 12);

// 看护线（src/care-line.js，影子）：每晚回头看一遍她难受得久不久、重不重，只写日志和报告，不发、不改她的感受。
// 放在接模型前面：模型接不上也照看。config 的 careLine：{ enabled, sustainedScore, sustainedHours, peakScore, peakMinutes }
// 2026-12-16 白珑也看（同一套；她的激素、身体、身体核心在 sanmei/state，心情在她脑子 最近/心情.json，余温 共享/余温/sanmei.json——
// careSources 按住户表认；哪样还没有，那一格就不算，不当难受也不当没事）。白天提醒跟姐姐们一样由桥接那边每 30 分钟看
if ((flag('--night') || flag('--care')) && cfg.careLine?.enabled !== false) {
  try {
    const cw = isSister ? 'sister' : isSanmei ? 'sanmei' : 'fish';
    const { enabled: _on, live: _live, ...careCfg } = cfg.careLine || {};
    // 2026-11-26 看护线落地：白天由桥接每 30 分钟看、该叫就叫；夜里这次只写报告不记账（live 关了才照旧记）
    const r = runCareLine({ root: ROOT, who: cw, name: brain.name, sources: careSources(ROOT, cw, { dshDir: B.DSH_DIR, brainDir: brain.dir }), now: Date.now(), skewMs, cfg: careCfg, dry: flag('--dry') || cfg.careLine?.live !== false });
    const cf = path.join(ROOT, 'workspace', '妈妈', '看护线影子', `${reportDay}.md`);
    fs.mkdirSync(path.dirname(cf), { recursive: true });
    if (!fs.existsSync(cf)) fs.writeFileSync(cf, `# 看护线（影子）${reportDay}\n\n只看、只记：不发 QQ、不写信、不改她们的感受。每晚她睡下时回头看一遍；同一天跑几回，往后接。\n\n`);
    fs.appendFileSync(cf, `${renderCareSection([r])}\n`);
    console.log(`[看护] ${brain.name}：看了 ${r.from} ～ ${r.to}，难受分最高 ${r.dist.max}，记下 ${r.logged.length} 段`);
  } catch (error) { console.error(`[看护] ${brain.name}：没看成：${error?.message ?? error}`); }
}

// 带记忆（分层记忆第 3 步，src/experience-carry.js，影子）：只读会话存档，算「新办法每轮带什么」跟旧办法比；不调模型，不改她们看到的。
// --night：接着上回算到哪（没有就最近 24 小时）；--carry --day D：只算这一天、算完就退（不跑 L1 那些）。--carry-lag none：经历随时进库（偏乐观）
async function carryShadow(dir) {
  const cc = ec.carry || {};

  if (cc.enabled === false || isSanmei) return;

  const dayFrom = (d) => Date.parse(`${d}T00:00:00+08:00`);
  const st = readJson(path.join(brain.dir, '经历', '带记忆影子进度.json')) || {};
  const to = flag('--night') ? realNow() : Math.min(realNow(), dayFrom(days.at(-1)) + 86_400e3 - 1);
  const from = flag('--night') ? Math.max(Number(st.lastTo) || 0, realNow() - 86_400e3) : dayFrom(days[0]);
  const sdir = cc.sessionsDir || (isSister ? path.join(os.homedir(), '.claude', 'projects', claudeProjectSlug(brain.home)) : dshSessionsDirFor(path.join(B.PROJECT_ROOT, 'state', 'agents'), B.DSH_DIR));
  const load = isSister ? loadSisterTurns : loadWhaleTurns;
  const lag = opt('--carry-lag', cc.lag || 'night');
  const r = await runCarry({
    brainDir: brain.dir, who, root: ROOT, lag, from, to, dry: flag('--dry'), embed: flag('--no-embed') ? null : embed,
    loadTurns: (since) => load(sdir, since + skewMs, { skewMs }),
    frozenPages: [{ label: '灵魂内核', text: readText(brain.soulCore) }, { label: '我自己', text: readText(brain.self) }, { label: '此刻的我', text: readText(brain.selfNow) }],
    now: realNow, log: (m) => console.log(`[带记忆] ${brain.name}：${m}`)
  });
  const all = flag('--dry') ? r.rows : readJsonl(path.join(brain.dir, '经历', '带记忆影子.jsonl')).filter((x) => x.lag === lag);

  for (const d of [...new Set(r.rows.map((x) => x.day))].sort()) {
    const seen = new Set();
    const dayRows = all.filter((x) => x.day === d && !seen.has(`${x.sid}|${x.at}`) && seen.add(`${x.sid}|${x.at}`));
    const s = { ...summarize(dayRows, { tpc: TOKENS_PER_CHAR[who] }), name: brain.name, lag };
    const jf = path.join(dir, `带记忆-${d}${flag('--dry') ? '-试跑' : ''}${lag === 'none' ? '-随时进库' : ''}.json`);
    const byWho = readJson(jf) || {};
    byWho[who] = s;
    fs.writeFileSync(jf, JSON.stringify(byWho, null, 1));
    fs.writeFileSync(jf.replace(/.json$/, '.md'), renderCarryReport(d, byWho));
    console.log(`[带记忆] ${brain.name} ${d}：回合 ${s.turns}，旧每轮 ${s.oldPerTurn} 字、新每轮 ${s.newPerTurn} 字（开头冻住 ${s.frozenPerSession}），重合 ${s.overlap}/${s.oldUniq}，漏 ${s.missed} → ${rel(jf.replace(/.json$/, '.md'))}`);
  }
}

// 灵魂后几层（src/soul-report.js，影子）：L0 底层、出生和启动、L2 感受、L6 需要 / 欲望 / 目标。只有欲望调模型（每周一次，或 --needs）；chat 没有就跳过那一步。
// 放在 L1～L5 后面（感受要给当晚新抽的经历记）。模型接不上也照跑。--soul 只跑这一段；config 的 soul.enabled=false 关。
async function soulShadow(chat) {
  if (cfg.soul?.enabled === false) return;

  try {
    const sw = isSister ? 'sister' : isSanmei ? 'sanmei' : 'fish';
    const s = await runSoulNight({ root: ROOT, brain, who: sw, selfNames: selfNamesOf(), chat, force: flag('--needs'), model: (isSister || isSanmei ? cfg.model : cfg.dsh?.model) || '', by: model, skewMs, dry: flag('--dry'), log: (m) => console.log(`[灵魂] ${brain.name}：${m}`) });
    const mf = writeSoulReport(ROOT, reportDay, sw, s, { brains: { fish: B.brainOf('whale').dir, sister: B.brainOf('sister').dir, sanmei: B.brainOf('sanmei').dir }, tag: flag('--dry') ? '-试跑' : '' });
    console.log(`[灵魂] ${brain.name}：L0 新 ${s.base.wrote} 格（共 ${s.base.total}），经历流 ${s.feel.total} 条（重启 +${s.events.boot}，换会话 +${s.events.session}），感受 新 ${s.feel.added}（有身体 ${s.feel.withBody}、有她的话 ${s.feel.withWords}），需要 ${s.needs.active.length} 样，欲望 ${s.desires.added + s.desires.kept} 条，目标 ${s.goals.total} 句 → ${rel(mf)}`);
  } catch (error) { console.error(`[灵魂] ${brain.name}：没算成：${error?.message ?? error}`); }
}

// 姐妹共用事件号（src/experience-shared.js）：只用两边聊天记录的时间和自己 L1 的出处，不读对方的 L1、信念、模式，不调模型。不进提示、不进想起。
function sharedIds() {
  if (isSanmei) return; // 姐妹俩之间的号，白珑不参与

  try {
    const r = assignShared({ brainDir: brain.dir, who, ownLogs: brain.chatLogs, otherLogs: B.brainOf(isSister ? 'whale' : 'sister').chatLogs, now: realNow, dry: flag('--dry') });
    console.log(`[共用号] ${brain.name}：${r.items} 条里 ${r.inSession} 条出自两人都在的会话，${r.withId} 条有号（${r.ids} 个号），这回改了 ${r.changed} 条`);
  } catch (error) { console.error(`[共用号] ${brain.name}：没算成：${error?.message ?? error}`); }
}

let soulDone = false;

try {
  if (flag('--shared')) {
    sharedIds();
    unlock();
    process.exit(process.exitCode || 0);
  }

  if (flag('--carry')) {
    const dir = path.join(ROOT, 'workspace', '妈妈', '经历库影子');
    fs.mkdirSync(dir, { recursive: true });
    await carryShadow(dir);
    unlock();
    process.exit(process.exitCode || 0);
  }

  if (flag('--soul')) {
    soulDone = true;
    await soulShadow(flag('--needs') ? await modelChat(model) : null);
    unlock();
    process.exit(process.exitCode || 0);
  }

  if (isSanmei && !flag('--skip-l1')) { try { await sanmeiChatMd(); } catch (error) { console.error(`[经历] ${brain.name}：聊天记录没整理成：${error?.message ?? error}`); } }

  const chat0 = await modelChat(model);
  // 回填一轮、回填完的重算可能比 30 分钟长（姐姐一次最多 3 分钟）：每次调模型碰一下锁，别让它过期
  const chat = flag('--backfill') || flag('--skip-l1') ? (s, u) => { try { fs.utimesSync(LOCK, new Date(), new Date()); } catch { /* 锁没了不影响这次 */ } return chat0(s, u); } : chat0;
  const dir = path.join(ROOT, 'workspace', '妈妈', '经历库影子');
  // 2026-11-26 老大「像压缩上下文那样」：睡着时整合记忆（src/memory-consolidate.js + brain/consolidate.py）。很久没想起过的旧聊天：
  // 经历概括过的退出想起，没概括过的按天写一段「我记得的样子」进 日子/整合/ 再退出。config sleepConsolidate.apply=false 关；--consolidate 单跑；--dry 只看不写。
  if ((flag('--night') || flag('--consolidate')) && cfg.sleepConsolidate?.apply !== false) {
    try {
      const { runConsolidate, CONSOLIDATE } = await import('../src/memory-consolidate.js');
      const cc = { ...CONSOLIDATE, ...(cfg.sleepConsolidate || {}) };
      const r = await runConsolidate({ root: ROOT, brainId: who, brainDir: brain.dir, selfName: isSister ? '姐姐' : brain.name, selfIsSister: isSister, chat: chat0, dry: flag('--dry'), cfg: cc, log: (m) => console.log(`[整合] ${brain.name}：${m}`) });
      console.log(`[整合] ${brain.name}：经历概括过的 ${r.covered} 段里退出 ${r.retiredCovered}；没概括过的 ${r.filesTotal} 处里这晚整合 ${r.files.filter((f) => f.ok).length} 处、退出 ${r.retiredFiles} 段`);
      for (const f of r.files.filter((x) => x.ok)) console.log(`[整合] ${brain.name}：${f.day} ${f.place}：${f.summary}`);
      if (flag('--consolidate')) { unlock(); process.exit(0); }
    } catch (error) { console.error(`[整合] ${brain.name}：没整合成：${error?.message ?? error}`); }
  }
  fs.mkdirSync(dir, { recursive: true });
  const stats = flag('--skip-l1') ? null : await runNight({
    brainDir: brain.dir, who, selfName: brain.name, selfNames: selfNamesOf(),
    ownerName: '老大', sources, days, chat, embed: flag('--no-embed') ? null : embed, maxCalls, by: model,
    now: realNow, dry: flag('--dry'), backfill: flag('--backfill'), log: (m) => console.log(`[经历] ${brain.name}：${m}`)
  });
  // L2 这段日子（src/experience-scenes.js）：只读 L1。每晚就近归（不调模型）；离上回 ≥7 天（或 --weekly）调模型整理一次
  const sc = ec.scenes || {};
  const scenes = sc.enabled === false || flag('--dry') || flag('--backfill') ? null : await runScenes({
    brainDir: brain.dir, selfName: brain.name, chat, weekly: flag('--weekly'), maxCalls: Math.max(1, Number(opt('--scene-calls', '')) || Number(sc.maxCalls) || 3), by: model,
    now: realNow, log: (m) => console.log(`[场景] ${brain.name}：${m}`)
  });
  if (scenes) scenes.selfName = brain.name;
  if (scenes?.weekly) {
    const sf = path.join(dir, `场景-${reportDay}.json`);
    const allS = readJson(sf) || {};
    allS[who] = scenes;
    fs.writeFileSync(sf, JSON.stringify(allS, null, 1));
    fs.writeFileSync(sf.replace(/\.json$/, '.md'), renderScenesReport(reportDay, allS, { brainDirs: Object.fromEntries(Object.keys(allS).map((w) => [w, B.brainOf(w).dir])) }));
  }
  // L4 模式 + L5 信念（src/experience-beliefs.js）：只读 L1、L2；每周一次（离上回 ≥7 天，或 --beliefs / --weekly），跟在 L2 后面
  const bc = ec.beliefs || {};
  const beliefs = bc.enabled === false || flag('--dry') || flag('--backfill') ? null : await runBeliefs({
    brainDir: brain.dir, selfName: brain.name, ownerName: '老大', aliases: BELIEF_ALIASES[who], chat, force: flag('--beliefs') || flag('--weekly'),
    maxCalls: Math.max(2, Number(opt('--belief-calls', '')) || Number(bc.maxCalls) || 4), cardLines: cardLinesFor(who), soulCoreText: readText(brain.soulCore), by: model,
    now: realNow, log: (m) => console.log(`[信念] ${brain.name}：${m}`)
  });
  if (beliefs?.ran) {
    beliefs.selfName = brain.name;
    const bf = path.join(dir, `信念-${reportDay}.json`);
    const allB = readJson(bf) || {};
    allB[who] = { ...beliefs, patterns: { ...beliefs.patterns, below: beliefs.patterns.below.slice(0, 20) } };
    fs.writeFileSync(bf, JSON.stringify(allB, null, 1));
    fs.writeFileSync(bf.replace(/\.json$/, '.md'), renderBeliefsReport(reportDay, allB, { brainDirs: Object.fromEntries(Object.keys(allB).map((w) => [w, B.brainOf(w).dir])) }));
    console.log(`[信念] ${brain.name}：调 ${beliefs.calls} 次，模式 ${beliefs.patternsNow} 条（差次数的 ${beliefs.patterns.below.length}），信念 ${beliefs.beliefsNow} 条${beliefs.check ? `，对照 ${Object.entries(beliefs.check).map(([k, v]) => `${k} ${v}`).join(' ')}` : ''}${beliefs.failed.length > 0 ? `，没成：${beliefs.failed.join('；')}` : ''}`);
  }
  // L3 判定门（src/experience-gate.js）：只读 L2（和挂的 L1），对照她写的那几页；每月一次（或 --gate），只提醒不改她的字，影子期只写文件
  const gc = ec.gate || {};
  const gate = gc.enabled === false || flag('--dry') || flag('--backfill') ? null : await runGate({
    brainDir: brain.dir, selfName: brain.name, inputs: [...defaultGateInputs(brain, gc.extraInputs), beliefGateInput(brain.dir)].filter(Boolean), chat, force: flag('--gate'),
    maxCalls: Number(gc.maxCalls ?? 1), by: model, now: realNow, log: (m) => console.log(`[判定门] ${brain.name}：${m}`)
  });
  if (gate?.ran) {
    const gf = path.join(dir, `判定门-${reportDay}.json`);
    const allG = readJson(gf) || {};
    allG[who] = gate;
    fs.writeFileSync(gf, JSON.stringify(allG, null, 1));
    fs.writeFileSync(gf.replace(/\.json$/, '.md'), renderGateReport(reportDay, allG));
    console.log(`[判定门] ${brain.name}：提醒 ${gate.reminders.length} 条，强化 ${gate.reinforce.length} 句${gate.skippedRepeat ? `，近期提过 ${gate.skippedRepeat}` : ''}${gate.failed.length > 0 ? '，没成' : ''}`);
  }
  if (flag('--night')) {
    try { await carryShadow(dir); } catch (error) { console.error(`[带记忆] ${brain.name}：没算成：${error?.message ?? error}`); }

    sharedIds();
    // 2026-11-10 老大：月志（一天一行）和提前三天预测（影子，只记不进提示词）
    try { console.log(`[月志] ${brain.name}：这个月 ${updateMonthLog(brain.dir, bjDay(realNow()))} 天`); } catch (error) { console.error(`[月志] ${brain.name}：没写成：${error?.message ?? error}`); }
    if (!isSanmei) try { const f = runForesee(ROOT, who === 'sister' ? 'sister' : 'fish', realNow()); console.log(`[预测影子] ${brain.name}：${JSON.stringify(f)}`); } catch (error) { console.error(`[预测影子] ${brain.name}：没算成：${error?.message ?? error}`); }
    soulDone = true;
    await soulShadow(chat);
  }

  const sceneLine = scenes ? `；场景 ${scenes.scenes} 个（${scenes.weekly ? `每周整理：调 ${scenes.calls} 次，新建 ${scenes.created} 合并 ${scenes.merged + scenes.capped} 归进 ${scenes.assigned}；` : ''}每晚就近归 ${scenes.assignedNightly}）` : '';
  if (!stats) {
    console.log(`[经历] ${brain.name}${sceneLine || '：场景关着'}`);
  } else if (flag('--backfill') && stats.calls === 0) {
    // 回填最后那轮是空的（确认这天抽完了）：不写日报，不然「相近用向量找」会被这轮盖成字面
    console.log(`[回填] ${JSON.stringify({ calls: 0, chunks: 0, chunksLeft: stats.chunksLeft, candidates: 0, actions: stats.actions, usage: stats.usage, failed: stats.failed.length, total: stats.total })}`);
  } else {
    stats.scenes = scenes;
    const jf = path.join(dir, `${reportDay}${flag('--dry') ? '-试跑' : ''}.json`);
    const all = readJson(jf) || {};
    all[who] = mergeDayStats(all[who], stats);
    fs.writeFileSync(jf, JSON.stringify(all, null, 1));
    const mf = jf.replace(/\.json$/, '.md');
    fs.writeFileSync(mf, renderDayReport(reportDay, all));
    const a = stats.actions;
    if (flag('--backfill')) console.log(`[回填] ${JSON.stringify({ calls: stats.calls, chunks: stats.chunks, chunksLeft: stats.chunksLeft, candidates: stats.candidates, actions: a, usage: stats.usage, failed: stats.failed.length, total: stats.total })}`);
    console.log(`[经历] ${brain.name} ${days.join(',')}：调模型 ${stats.calls} 次，抽 ${stats.candidates} 条（当晚并 ${stats.inRunMerged}），存 ${a.存} 跳过 ${a.跳过} 更新 ${a.更新} 合并 ${a.合并}，库里 ${stats.total} 条${stats.chunksLeft ? `，剩 ${stats.chunksLeft} 块留到下回` : ''}${stats.failed.length > 0 ? `，没成 ${stats.failed.length} 处` : ''}${sceneLine} → ${rel(mf)}`);
  }
} catch (error) {
  console.error(`[经历] ${brain.name}：没整理成：${error?.message ?? error}`);
  process.exitCode = 1;

  if (flag('--night') && !soulDone) await soulShadow(null);
} finally { unlock(); }
