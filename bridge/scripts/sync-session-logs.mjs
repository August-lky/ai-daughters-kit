// 把妈妈这边的 Claude Code 会话原文同步到 workspace/妈妈/会话记录/全部/：每个会话一个 zip，加一份索引。
// 只重打有变化的；原文不脱敏，只放本机（这个文件夹在 .git/info/exclude 里，也不进备份）。
// 姐姐自己的会话（E--qq-bridge-sister-home）不收：里面有她的思考内容。
//   node scripts/sync-session-logs.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bjFormat } from '../src/bj-time.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');
const PROJECTS = ['E--', 'E--qq-bridge'];
const OUT_DIR = path.join(ROOT, 'workspace', '妈妈', '会话记录', '全部');
const TAR = String.raw`C:\Windows\System32\tar.exe`;
const HEAD_BYTES = 256 * 1024;

function newestMtime(p) {
  const st = fs.statSync(p);

  if (!st.isDirectory()) return st.mtimeMs;

  let newest = st.mtimeMs;

  for (const e of fs.readdirSync(p)) newest = Math.max(newest, newestMtime(path.join(p, e)));

  return newest;
}

function firstUserText(obj) {
  if (obj.type !== 'user' || obj.isMeta) return '';

  const c = obj.message?.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.find((x) => x.type === 'text')?.text || '' : '';

  return text.startsWith('<') ? '' : text.replaceAll(/\s+/g, ' ').trim();
}

/** 标题：老大起的名字 > 自动标题 > 第一句话。标题都在文件开头附近，不用读完整个文件。 */
function sessionTitle(file) {
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(Math.min(HEAD_BYTES, fs.fstatSync(fd).size));
  fs.readSync(fd, buf, 0, buf.length, 0);
  fs.closeSync(fd);
  let custom = '', ai = '', first = '';

  for (const line of buf.toString('utf8').split('\n')) {
    let obj;

    try { obj = JSON.parse(line); } catch { continue; }

    if (obj.type === 'custom-title') custom = obj.customTitle || custom;
    else if (obj.type === 'ai-title') ai = obj.aiTitle || ai;
    else if (!first) first = firstUserText(obj);
  }

  return custom || ai || first.slice(0, 40) || '（没有标题）';
}

function zipSession(srcDir, id, dest) {
  const parts = [`${id}.jsonl`];

  if (fs.existsSync(path.join(srcDir, id))) parts.push(id);

  // 先写到系统临时目录再挪进来：tar 对带中文的 -f 路径不可靠
  const tmp = path.join(os.tmpdir(), `sync-session-${id}.zip`);
  const r = spawnSync(TAR, ['-a', '-c', '-f', tmp, ...parts], { cwd: srcDir, encoding: 'utf8' });

  if (r.status !== 0) {
    fs.rmSync(tmp, { force: true });
    throw new Error((r.stderr || r.error?.message || `tar 退出码 ${r.status}`).trim());
  }

  fs.copyFileSync(tmp, dest);
  fs.rmSync(tmp, { force: true });
}

function main() {
  const rows = [];
  let zipped = 0, skipped = 0;
  const failed = [];

  for (const project of PROJECTS) {
    const srcDir = path.join(PROJECTS_DIR, project);
    const outDir = path.join(OUT_DIR, project);
    fs.mkdirSync(outDir, { recursive: true });

    for (const name of fs.readdirSync(srcDir).filter((x) => x.endsWith('.jsonl'))) {
      const id = name.slice(0, -'.jsonl'.length);
      const jsonl = path.join(srcDir, name);
      const sub = path.join(srcDir, id);
      const dest = path.join(outDir, `${id}.zip`);
      const mtime = Math.max(newestMtime(jsonl), fs.existsSync(sub) ? newestMtime(sub) : 0);

      if (fs.existsSync(dest) && fs.statSync(dest).mtimeMs >= mtime) {
        skipped += 1;
      } else {
        try {
          zipSession(srcDir, id, dest);
          zipped += 1;
        } catch (error) {
          failed.push(`${project}/${id}：${error.message}`);
          continue;
        }
      }

      rows.push({ project, id, mtime, title: sessionTitle(jsonl), mb: fs.statSync(dest).size / 1_048_576 });
    }
  }

  rows.sort((a, b) => b.mtime - a.mtime);
  const lines = [
    '# 全部会话（索引）',
    '',
    `同步到 ${bjFormat()}（北京时间），共 ${rows.length} 个。重新同步：\`node scripts/sync-session-logs.mjs\`。`,
    '',
    '| 最后活动 | 标题 | 会话号 | 压缩后 |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${bjFormat(r.mtime, 'MM-DD HH:mm')} | ${r.title.replaceAll('|', '/')} | \`${r.project}/${r.id}\` | ${r.mb.toFixed(1)}MB |`),
    '',
  ];
  fs.writeFileSync(path.join(OUT_DIR, '索引.md'), lines.join('\n'));
  const totalMb = rows.reduce((s, r) => s + r.mb, 0);
  console.log(`打包 ${zipped} 个，没变跳过 ${skipped} 个，压缩后共 ${totalMb.toFixed(0)}MB`);

  for (const f of failed) console.log(`失败 ${f}`);

  process.exitCode = failed.length > 0 ? 1 : 0;
}

main();
