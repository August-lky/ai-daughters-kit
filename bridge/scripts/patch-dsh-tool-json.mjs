// 给 DSH 的 DeepSeek 适配器补「工具参数漏引号就补回」（见 scripts/dsh-tool-json-repair.js）。
// 用法：node scripts/patch-dsh-tool-json.mjs [适配器 index.js 路径] [--check]
// 可重复跑；DSH 升级后适配器会被换掉，再跑一次即可。改之前留 .bak-tooljson-<日期>。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_TARGET = path.join(process.env.APPDATA || '', 'dsh-tauri', 'dependencies', 'dsh', 'node_modules',
  '@deepseek-ai', 'dsh-llm-deepseek', 'lib', 'index.js');
const MARK = '/* qq-bridge:tool-json-repair */';
const CALL_FROM = 'if (block.content.type === "tool-call" && block.json.length > 0) block.content.arguments = block.json;';
const CALL_TO = `if (block.content.type === "tool-call" && block.json.length > 0) block.content.arguments = __qqRepairToolJson(block.json); ${MARK}`;
const ANCHOR = '//#region lib/types/adapter.js';

export function repairSource() {
  const src = fs.readFileSync(path.join(__dirname, 'dsh-tool-json-repair.js'), 'utf8');
  const start = src.indexOf('function __qqRepairToolJson');
  const end = src.indexOf('\nexport {');

  if (start === -1 || end === -1) throw new Error('dsh-tool-json-repair.js 结构变了');

  return src.slice(start, end).trimEnd();
}

export function patchText(text) {
  if (text.includes(MARK)) return { text, state: 'already' };

  const calls = text.split(CALL_FROM).length - 1;
  const anchors = text.split(ANCHOR).length - 1;

  if (calls !== 1 || anchors !== 1) return { text, state: `not-matched(calls=${calls}, anchors=${anchors})` };

  const fn = `${MARK}\n${repairSource()}\n`;
  const next = text.replace(CALL_FROM, CALL_TO).replace(ANCHOR, fn + ANCHOR);

  return { text: next, state: 'patched' };
}

// 2026-11-25：DSH 0.34 起核心是一个 asar，适配器在 asar 里面。
// 改法：先写一份 <asar>.patched-tmp（原 asar 不动，DSH 开着也能跑）；加 --swap 时再把原 asar 改名留底、换上新的（要先停 DSH）。
const ASAR_INNER = 'node_modules/@deepseek-ai/dsh-llm-deepseek/lib/index.js';

async function mainAsar(asarPath, { checkOnly, swap }) {
  const { readEntry, writeWithEntry } = await import('./dsh-asar.mjs');
  const tmp = `${asarPath}.patched-tmp`;

  if (swap) {
    if (!fs.existsSync(tmp)) throw new Error('没有 .patched-tmp，先不带 --swap 跑一次');

    const stamp = new Date().toISOString().slice(5, 10).replace('-', '');
    const bak = `${asarPath}.bak-tooljson-${stamp}`;

    if (fs.existsSync(bak)) fs.rmSync(asarPath); else fs.renameSync(asarPath, bak);

    fs.renameSync(tmp, asarPath);
    console.log(`[patch-dsh-tool-json] asar 已换上补丁版，原件留在 ${bak}`);

    return;
  }

  const { text: next, state } = patchText(readEntry(asarPath, ASAR_INNER).toString('utf8'));
  console.log(`[patch-dsh-tool-json] ${asarPath} :: ${ASAR_INNER}: ${state}`);

  if (state !== 'patched' || checkOnly) {
    process.exitCode = state === 'already' || state === 'patched' ? 0 : 1;

    return;
  }

  writeWithEntry(asarPath, ASAR_INNER, Buffer.from(next, 'utf8'), tmp);
  const back = patchText(readEntry(tmp, ASAR_INNER).toString('utf8')).state;

  if (back !== 'already') throw new Error(`写出来的 asar 读回不对（${back}）`);

  console.log(`[patch-dsh-tool-json] 补丁版写到 ${tmp}；停掉 DSH 后加 --swap 换上`);
}

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const explicit = args.find((a) => !a.startsWith('--'));

  if (explicit?.endsWith('.asar') || (!explicit && !fs.existsSync(DEFAULT_TARGET))) {
    const { DEFAULT_ASAR } = await import('./dsh-asar.mjs');

    await mainAsar(explicit || DEFAULT_ASAR, { checkOnly, swap: args.includes('--swap') });

    return;
  }

  const target = explicit || DEFAULT_TARGET;
  const text = fs.readFileSync(target, 'utf8');
  const { text: next, state } = patchText(text);
  console.log(`[patch-dsh-tool-json] ${target}: ${state}`);

  if (state !== 'patched' || checkOnly) {
    process.exitCode = state === 'already' || state === 'patched' ? 0 : 1;

    return;
  }

  const stamp = new Date().toISOString().slice(5, 10).replace('-', '');
  const bak = `${target}.bak-tooljson-${stamp}`;

  if (!fs.existsSync(bak)) fs.copyFileSync(target, bak);

  fs.writeFileSync(target, next);
  console.log(`[patch-dsh-tool-json] 已改，原文件留在 ${bak}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[patch-dsh-tool-json] ${error.message}`);
    process.exitCode = 1;
  });
}
