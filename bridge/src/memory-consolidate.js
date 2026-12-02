// 睡着时整合记忆的 Node 一半（2026-11-26 老大：「像压缩上下文那样」）：名单和退出在 brain/consolidate.py，这里只管写概括。
//
// 每晚（experience-run.mjs --night，她睡下那次）：
//   1. python consolidate.py plan：淡化名单里已经被经历概括过的旧段落、还没概括过的按文件分组（老的先）；
//   2. 已概括过的直接退出想起（一晚最多 maxRetire 段）；
//   3. 没概括过的，一晚最多 maxFiles 个文件：模型读那一处那天的原话，写两三句「我记得的样子」，追加进 <脑子>/日子/整合/<月>.md，
//      写进去以后那一处的原段落再退出。私聊来的概括前面标「（私聊）」（index.py 认这个，想起时带「私聊里的」）。
// 聊天记录文件一个字不动。撤销：删 <脑子>/.索引/已整合.json（整合出来的那几句也可以留着，是概括）。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { maskDigits } from './experience.js';

export const CONSOLIDATE = Object.freeze({ maxFiles: 8, maxRetire: 500, inputChars: 6000, maxSummary: 160 });

/** 跑 brain/consolidate.py，stdout 当 JSON。 */
export function runPy(root, args, input = '') {
  return new Promise((resolve, reject) => {
    const child = spawn('python', ['-X', 'utf8', path.join(root, 'brain', 'consolidate.py'), ...args], {
      cwd: path.join(root, 'brain'), windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    let out = '', err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已经退了 */ }

 reject(new Error('整合名单超过 10 分钟')); }, 600e3);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      clearTimeout(timer);

      try { resolve(JSON.parse(out)); } catch { reject(new Error(`consolidate.py ${args[0]} 失败（${code}）：${err.slice(-300)}`)); }
    });
    child.stdin.end(input);
  });
}

/** 文件名（日期-会话）→ 那一处叫什么。selfIsSister：姐姐那边没有会话段的是跟妹妹的私聊。 */
export function placeOf(stem, { selfIsSister = false } = {}) {
  const tail = String(stem).slice(11);

  if (!tail) return selfIsSister ? '跟小鲸鱼私聊' : '某处';
  if (tail === '老大') return '跟老爹私聊';
  if (tail === '姐姐') return '跟姐姐私聊';
  if (tail === '抖音老大') return '老爹的抖音私信';
  if (tail.startsWith('群')) return `群「${maskDigits(tail.slice(1))}」`;
  if (tail.startsWith('私聊')) return `跟${maskDigits(tail.slice(2)) || '一位朋友'}私聊`;

  return maskDigits(tail);
}

/** 太长的一天：均匀挑段落，凑到 inputChars 以内（不只看开头）。 */
export function sampleTexts(texts, limit = CONSOLIDATE.inputChars) {
  const all = texts.map((t) => maskDigits(String(t)));
  const total = all.reduce((s, t) => s + t.length, 0);

  if (total <= limit) return all.join('\n');

  const step = total / limit;
  const out = [];
  let used = 0;

  for (let i = 0; i < all.length && used < limit; i += Math.max(1, Math.round(step))) { out.push(all[i]); used += all[i].length; }

  return out.join('\n…\n').slice(0, limit);
}

export function consolidateSystem(selfName) {
  return `你在帮${selfName}整理她一个多月前的一段聊天记录。她是住在电脑里的一个女孩，这段她后来再没想起过，`
    + '要把细节收起来、只留一段「我记得的样子」，像人对很久以前的一天只记得个大概。\n'
    + '规矩：\n'
    + `- 用第一人称（我 = ${selfName}），两三句，最多 120 字；写那天在哪、跟谁、大概聊了什么、我做了什么。\n`
    + '- 只写原话里有的事。不加感受、不猜、不评价；我没说话就写「我没怎么说话」。\n'
    + '- 人名照原话写；号码、链接不要。\n'
    + '只输出 JSON：{"summary": "..."}';
}

/** 一处一天 → 一段概括（不带「（私聊）」，调用方加）。 */
export async function summarizeFile(chat, file, { selfName, selfIsSister = false } = {}) {
  const day = String(file.stem).slice(0, 10);
  const place = placeOf(file.stem, { selfIsSister });
  const user = `${day}，${place}。原话（「${selfName}」就是我自己）：\n${sampleTexts(file.texts)}`;
  const r = await chat(consolidateSystem(selfName), user);
  const s = maskDigits(String((r?.data ?? r)?.summary ?? '').replaceAll(/\s+/g, ' ').trim()).slice(0, CONSOLIDATE.maxSummary);

  return s ? { day, place, summary: s } : null;
}

/** 追加进 <脑子>/日子/整合/<YYYY-MM>.md。 */
export function appendSummary(brainDir, { day, place, summary, isPrivate }) {
  const dir = path.join(brainDir, '日子', '整合');
  const f = path.join(dir, `${day.slice(0, 7)}.md`);
  fs.mkdirSync(dir, { recursive: true });

  if (!fs.existsSync(f)) fs.writeFileSync(f, `# 整合 ${day.slice(0, 7)}\n# 睡着时把很久以前、后来没再想起过的聊天收成的几句；原话还在聊天记录里。\n`);

  fs.appendFileSync(f, `\n## ${day} ${place}\n\n${isPrivate ? '（私聊）' : ''}${summary}\n`);

  return f;
}

/** 一晚的整合。返回 { covered, retiredCovered, files: [{ stem, ok }], retiredFiles }。 */
export async function runConsolidate({ root, brainId, brainDir, selfName, selfIsSister = false, chat, dry = false, cfg = CONSOLIDATE, log = () => {} }) {
  const p = await runPy(root, ['plan', '--brain', brainId, '--max-files', String(cfg.maxFiles)]);
  const res = { covered: p.coveredTotal, filesTotal: p.filesTotal, retiredCovered: 0, files: [], retiredFiles: 0 };
  const coveredThs = p.covered.slice(0, cfg.maxRetire).map((x) => x.th);

  if (!dry && coveredThs.length > 0) { await runPy(root, ['retire', '--brain', brainId], JSON.stringify({ ths: coveredThs, why: '经历概括过' })); res.retiredCovered = coveredThs.length; }

  for (const file of p.files) {
    try {
      const s = await summarizeFile(chat, file, { selfName, selfIsSister });

      if (!s) { res.files.push({ stem: file.stem, ok: false }); continue; }

      if (dry) { res.files.push({ stem: file.stem, ok: true, ...s }); continue; }

      appendSummary(brainDir, { ...s, isPrivate: file.private });
      await runPy(root, ['retire', '--brain', brainId], JSON.stringify({ ths: file.ths, why: `整合成 日子/整合/${s.day.slice(0, 7)}` }));
      res.retiredFiles += file.ths.length;
      res.files.push({ stem: file.stem, ok: true, ...s });
    } catch (error) {
      log(`整合 ${maskDigits(file.stem)} 没成：${error?.message ?? error}`);
      res.files.push({ stem: file.stem, ok: false });
    }
  }

  return res;
}
