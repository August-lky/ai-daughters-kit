// 找桌面版自带的 Claude Code 命令行（claude.exe），三处共用：姐姐、姐姐的抖音私信、妈妈信箱。
// 桌面版换过几次放法，每处都找，挑修改时间最新的那份，跟着桌面版走：
//   1. %APPDATA%\Claude\claude-code                                  —— 老的安装版
//   2. %LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\claude-code —— 2026-10-26 商店版（MSIX）私有目录
//   3. %LOCALAPPDATA%\Claude-Data\claude_*\claude-code               —— 2026-12-07 新机器上的商店版放在这里
// 每处下面是 <版本>\<哈希>\claude.exe。
import fs from 'node:fs';
import path from 'node:path';

const CODE_DIR = 'claude-code';

function subdirs(dir, re = null) {
  try {
    return fs.readdirSync(dir).filter((d) => !re || re.test(d));
  } catch {
    return []; // 这处没有
  }
}

export function claudeCodeRoots(env = process.env) {
  const local = env.LOCALAPPDATA || '';
  const pkgs = path.join(local, 'Packages');
  const data = path.join(local, 'Claude-Data');

  return [
    path.join(env.APPDATA || '', 'Claude', CODE_DIR),
    ...subdirs(pkgs, /^Claude_/).map((d) => path.join(pkgs, d, 'LocalCache', 'Roaming', 'Claude', CODE_DIR)),
    ...subdirs(data, /^claude_/i).map((d) => path.join(data, d, CODE_DIR))
  ];
}

/** 一处装的所有 claude.exe：<版本>\<哈希>\claude.exe */
function exesIn(root) {
  const found = [];

  for (const v of subdirs(root)) {
    for (const h of subdirs(path.join(root, v))) {
      const p = path.join(root, v, h, 'claude.exe');

      if (fs.existsSync(p)) found.push({ p, t: fs.statSync(p).mtimeMs });
    }
  }

  return found;
}

export function findClaudeExe(roots = claudeCodeRoots()) {
  const found = [roots].flat().flatMap((root) => exesIn(root));

  return found.sort((a, b) => b.t - a.t)[0]?.p || null;
}
