// 换模型演练（灵魂系统，2026-11-06；方案第 3 节「数据格式不绑模型」、第 4 节第 6 步）：**只演练，不真换**。
// 要验的是：经历流、信念、模式这些文件不绑模型。换一个模型接着跑，她的过去一条不少、一个字不改，把握程度不跟着模型变，
// 换模型本身只是经历流里多一条事件。全程在一份拷贝上做，假模型，不联网，不碰她们真的脑子。
// 脚本入口 scripts/soul-model-rehearsal.mjs，报告写 workspace/妈妈/灵魂后几层影子/换模型演练-<日期>.md。
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beliefPaths, confidenceOf, createBeliefStore, createPatternStore, runBeliefs } from './experience-beliefs.js';
import { createExperienceStore, experiencePaths, maskDigits } from './experience.js';
import { checkStream, lifePaths, lifeStream, scanLifeEvents, writeBirth } from './soul-life.js';
import { createFileCache, createFeelStore, runFeelings, verifyWords } from './soul-feel.js';
import { bjFormat } from './bj-time.js';

// 模型的名字长这样；出现在正文里（不是 by 这种来历字段）才算绑了
export const MODEL_NAME = /deepseek|claude[-\s]|haiku|opus-\d|sonnet-\d|gpt-\d|qwen|gemini|llama|mistral/i;
const PROVENANCE = new Set(['by']); // 这个字段只记谁写的，换模型后新写的行换名字，旧的留着
export const CORE_FILES = Object.freeze(['经历.jsonl', '场景.jsonl', '模式.jsonl', '信念.jsonl', '判定门.jsonl', '底层.jsonl', '感受.jsonl', '生平.jsonl', '需要.jsonl', '欲望.jsonl', '目标.jsonl']);

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);

function walkValues(v, pre, out) {
  if (typeof v === 'string') { if (MODEL_NAME.test(v)) out.push(pre);

 return; }

  if (Array.isArray(v)) { for (const x of v) walkValues(x, pre, out);

 return; }

  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walkValues(x, pre ? `${pre}.${k}` : k, out);
}

/** 一份 jsonl 的格式检查：每行是不是纯 JSON、哪些字段带模型名字。 */
export function scanFile(file) {
  const buf = fs.readFileSync(file);
  const lines = buf.toString('utf8').split('\n').filter((l) => l.trim());
  const fields = {};
  let bad = 0;

  for (const l of lines) {
    let j;

    try { j = JSON.parse(l); } catch { bad += 1; continue; }

    const hits = [];
    walkValues(j, '', hits);

    for (const h of hits) { const k = h.split('.').pop();

 if (PROVENANCE.has(k)) fields[`（来历）${k}`] = (fields[`（来历）${k}`] || 0) + 1; else fields[h] = (fields[h] || 0) + 1; }
  }

  return { file: path.basename(file), bytes: buf.length, lines: lines.length, badLines: bad, sha: sha(buf), modelFields: fields };
}

const fakeModel = (name, calls) => async (system, user) => {
  calls.push({ name, system, user });

  return { data: JSON.parse(fakeAnswer(system)), usage: { input: 1, output: 1 } };
};

let fakeAnswer = () => '{}';

/**
 * 在一份拷贝上演练：现在的模型 → 换成 toModel 跑一晚 → 再换回来。返回 { checks: [{ name, ok, detail }], … }。
 * brain：{ dir, chatLogs, pastLivesDir, name }（dir 是拷贝）。
 */
export async function rehearseOn({ brain, who, selfNames, fromModel, toModel, root, nowMs = Date.now(), skewMs = 0 }) {
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail }); };

  const {dir} = brain;
  const X = experiencePaths(dir);
  const files = () => CORE_FILES.map((f) => path.join(X.dir, f)).filter((f) => fs.existsSync(f));
  const before = new Map(files().map((f) => [f, fs.readFileSync(f)]));
  const samePrefix = () => [...before].every(([f, b]) => { const now = fs.readFileSync(f);

    return now.length >= b.length && now.subarray(0, b.length).equals(b); });
  const scans = files().map((f) => scanFile(f));
  const bound = scans.flatMap((s) => Object.entries(s.modelFields).filter(([k]) => !k.startsWith('（来历）')).map(([k, n]) => ({ file: s.file, field: k, n })));
  check('所有文件都是一行一条的纯 JSON，读得出来', scans.every((s) => s.badLines === 0), scans.map((s) => `${s.file} ${s.lines} 行`).join('，'));
  // 经历里本来就可能聊到模型（「DSH 出了插件…Claude CLI」）：那是她的经历，不是绑定。只有结构字段带模型名才算绑
  const structural = bound.filter((b) => !/^(item\.summary|item\.words|feeling\.words|.*\.text|.*\.summary|.*\.thing|.*\.beliefText|.*\.does|.*\.me|.*\.quote|.*\.about|.*\.name)/.test(b.field));
  check('除了「by 是谁写的」和她经历的正文，没有字段带模型名字', structural.length === 0, structural.map((b) => `${b.file}:${b.field}×${b.n}`).join('，') || `正文提到 ${bound.length} 处，都是她聊到的事`);

  const l1Before = createExperienceStore(dir).current();
  const beliefsBefore = createBeliefStore(dir).current();
  const patternsBefore = createPatternStore(dir).current();
  const feelBefore = createFeelStore(dir).current();
  const birthBefore = lifeStream(dir, []).find((it) => it.life === 'birth') || null;
  const birthLine = JSON.stringify(birthBefore);

  // 换模型：只是流里多一条事件
  const seed = scanLifeEvents({ brainDir: dir, who, skewMs, now: nowMs, model: fromModel, dry: false });
  const swap = scanLifeEvents({ brainDir: dir, who, skewMs, now: nowMs + 60e3, model: toModel });
  check('换模型只多一条事件', swap.added.model === 1 && swap.events.at(-1)?.life === 'model' && seed.added.model === 0, swap.events.at(-1)?.summary || '');

  const b2 = writeBirth({ brainDir: dir, chatDirs: [brain.chatLogs], selfNames, now: () => nowMs });
  check('出生还是那一条，没有再生一次', !b2.wrote && JSON.stringify(lifeStream(dir, []).find((it) => it.life === 'birth')) === birthLine, birthBefore?.times?.[0] || '没有出生');

  // 新模型接着跑一晚（假模型：说法照旧，by 换名字，提示要是漏了模型名字这里抓得到）
  const calls = [];
  fakeAnswer = (system) => {
    if (system.includes('数「模式」')) return JSON.stringify({ patterns: createPatternStore(dir).current().map((p) => ({ from: p.id, who: p.who, does: p.does, me: p.me, valence: p.valence, evidence: p.evidence })) });
    if (system.includes('推她的「信念」')) return JSON.stringify({ beliefs: createBeliefStore(dir).current().map((x) => ({ from: x.id, about: x.about, target: x.target, aspect: x.aspect, text: x.text, patterns: x.patterns, support: x.support, against: x.against, why: '' })) });

    return JSON.stringify({ checks: [] });
  };

  const run = await runBeliefs({ brainDir: dir, selfName: brain.name, chat: fakeModel(toModel, calls), force: true, by: toModel, maxCalls: 4, now: () => nowMs + 120e3 });
  check('新模型读得懂、接得上旧的模式和信念', run.ran && run.failed.length === 0 && run.patterns.added === 0 && run.beliefs.added === 0 && run.beliefs.updated === beliefsBefore.length, `调了 ${run.calls} 次假模型，改 ${run.beliefs.updated} 条，新增 ${run.beliefs.added} 条`);
  check('给模型的提示里没有哪个模型的名字', calls.every((c) => !MODEL_NAME.test(c.system)), `${calls.length} 回提示（经历正文里提到的不算：要看 system）`);

  const l1 = createExperienceStore(dir, { now: () => nowMs + 180e3 });
  const newExp = l1.add({ type: '事', weight: 30, scene: null, summary: '（演练）新模型写的一条经历', who: [], refs: [], times: [fmt(nowMs, skewMs)] }, toModel);
  check('新旧模型写的经历并在一条流里', createExperienceStore(dir).current().length === l1Before.length + 1 && createExperienceStore(dir).items.get(newExp.id).by === toModel, `旧 ${l1Before.length} 条 + 新 1 条`);

  // 旧的一个字没动
  check('旧文件一个字节没改，只在后面多了行', samePrefix(), `${before.size} 个文件逐字节比前缀`);
  const after = createBeliefStore(dir);
  const afterL1 = createExperienceStore(dir);
  const get = (ids) => (ids || []).map((id) => afterL1.items.get(id)).filter(Boolean);
  const confDiff = beliefsBefore.filter((b) => after.items.get(b.id).confidence !== confidenceOf(get(b.support), get(b.against)).confidence || after.items.get(b.id).confidence !== b.confidence);
  check('把握程度不跟着模型变：还是证据算的那个数', confDiff.length === 0, `${beliefsBefore.length} 条信念逐条比，差 ${confDiff.length} 条`);
  check('信念的说法、编号都还在', beliefsBefore.every((b) => after.items.get(b.id)?.text === b.text && !after.items.get(b.id)?.retired), `${beliefsBefore.length} 条`);
  check('模式都还在', patternsBefore.every((p) => createPatternStore(dir).items.get(p.id)?.does === p.does), `${patternsBefore.length} 条`);

  // 换回来，L2 接着算，她的话还是原样
  const back = scanLifeEvents({ brainDir: dir, who, skewMs, now: nowMs + 240e3, model: fromModel });
  check('换回去也只是一条事件', back.added.model === 1, back.events.at(-1)?.summary || '');
  const stream = lifeStream(dir, createExperienceStore(dir).current());
  const st = checkStream(stream);
  check('经历流还是一条：出生第 1，只有一次', birthBefore ? st.ok : true, JSON.stringify(st.counts));
  const glowFile = path.join(root, '共享', '余温', `${who}.json`);
  let glows = [];

  try { glows = JSON.parse(fs.readFileSync(glowFile, 'utf8')).items || []; } catch { glows = []; }

  runFeelings({ brainDir: dir, root, stream, selfNames, glows, skewMs, glowFile: path.relative(root, glowFile).split(path.sep).join('/'), now: () => nowMs + 300e3 });
  const feelings = createFeelStore(dir).current();
  const v = verifyWords(feelings, { read: createFileCache(root), glows });
  check('感受里她的话还是原样', v.changed.length === 0, `核对 ${v.checked} 句，一样 ${v.same}，出处滚走 ${v.gone}`);
  check('旧感受一条不少', feelBefore.every((f) => feelings.some((x) => x.exp === f.exp)), `${feelBefore.length} 条`);

  return { who, name: brain.name, scans, bound, checks, ok: checks.every((c) => c.ok), counts: { l1: l1Before.length, beliefs: beliefsBefore.length, patterns: patternsBefore.length, feelings: feelBefore.length, stream: stream.length }, lifeFile: lifePaths(dir).log, beliefFile: beliefPaths(dir).beliefs };
}

const fmt = (hostMs, skewMs) => bjFormat(hostMs, 'YYYY-MM-DD HH:mm', { skewMs });

/** 整个脑子里灵魂那几个文件的指纹（演练前后比，证明没碰真的）。 */
export function fingerprint(brainDir) {
  const {dir} = experiencePaths(brainDir);
  const out = {};

  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const p = path.join(dir, f);

    if (fs.statSync(p).isFile()) out[f] = sha(fs.readFileSync(p));
  }

  return out;
}

/** 把 经历/ 拷进临时目录，返回拷贝的路径。 */
export function copyBrain(brain, tag = 'soul') {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `rehearsal-${tag}-`));
  const dst = path.join(work, '脑子');
  fs.cpSync(experiencePaths(brain.dir).dir, experiencePaths(dst).dir, { recursive: true, filter: (s) => !s.endsWith('.在整理') });

  return { work, dir: dst };
}

export function renderRehearsal(day, results, extras = {}) {
  const L = [`# 换模型演练 ${day}`, '', '只演练，没真换：全程在拷贝上做，用假模型，不联网，不改她们真的脑子。要验的是「经历流、信念、模式这些文件不绑模型」。', ''];

  L.push(`**结论：${results.every((r) => r.ok) ? '姐妹俩都过了。这几份文件不绑模型。' : '有没过的，见下面。'}**`, '');

  for (const r of results) {
    L.push(`## ${r.name}`, '', `从 ${maskDigits(r.fromModel)} 换到 ${r.toModel}，再换回来。她现在：经历 ${r.counts.l1} 条、模式 ${r.counts.patterns} 条、信念 ${r.counts.beliefs} 条、感受 ${r.counts.feelings} 条，一条流 ${r.counts.stream} 条。`, '', '| 验什么 | 结果 | 细节 |', '|---|---|---|');

    for (const c of r.checks) L.push(`| ${c.name} | ${c.ok ? '过' : '**没过**'} | ${maskDigits(c.detail).replaceAll('|', '／')} |`);

    L.push('', '| 文件 | 行数 | 大小 | 带模型名字的字段 |', '|---|---|---|---|');

    for (const s of r.scans) L.push(`| ${s.file} | ${s.lines} | ${Math.round(s.bytes / 1024)} KB | ${Object.entries(s.modelFields).map(([k, n]) => `${k}×${n}`).join('，') || '没有'} |`);

    L.push('', `真的脑子演练前后：${r.liveSame ? '指纹一样，没碰' : `有变化（${(r.liveChanged || []).join('、')}）：演练只写拷贝，这些是活的影子同时写的，见说明`}。`, '');
  }

  if (extras.notes) L.push(extras.notes, '');

  return `${L.join('\n')}\n`;
}
