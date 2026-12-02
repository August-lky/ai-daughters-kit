// 每天凌晨清一次临时文件夹（2026-11-01 老大：C 盘被占了 227GB，「每天北京时间凌晨自动清理 temp」「正在使用的自动跳过」）。
//
// 清两样：
//   1. DSH 留下的 dsh-workspace-changes-* / dsh-subprocess-*：会话正常关才会删，重启是直接停进程，所以一直堆（单个能到 1GB 多）。
//      只删「DSH 这次启动以前」建的——DSH 正在用的不碰；DSH 没开就全是残留；问不到 DSH 启动时间就这一类先不删。
//   2. 临时文件夹第一层里 7 天没动过的东西（文件夹看里面最新的那个文件，里面有一个文件 7 天内动过就整个不碰）。
// 正在用的跳过：删之前先把它改个名——Windows 上里面有文件开着就改不了名，改不了就是有人在用，整个跳过，不会删一半。
// 改名成功再删；万一删到一半失败，留下的「*.clean-时间」下次接着删。
// 用法：node scripts/clean-temp.mjs [--dry]   （--dry 只数不删、不改名）
// 桥接每天凌晨自动备份（北京时间 4 点）跑完后接着叫一次（src/bridge.js「每天自动备份她」）。只输出数量和腾出的空间，不列文件名。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const DSH_RE = /^dsh-(?:workspace-changes|subprocess)-/;
const LEFTOVER_RE = /\.clean-\d+$/;
const OLD_MS = 7 * 24 * 3600e3;
const SCAN_MAX = 20_000; // 一个文件夹里翻这么多还没翻完，就当它在用、不碰

/** DSH 桌面版这次的启动时间（毫秒）；没开返回 0；问不到返回 null。 */
export function dshStartedAt() {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name like 'deepseek-harness-desktop%'\" | ForEach-Object { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }"],
    { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    const times = out.split(/\s+/).map(Number).filter((n) => n > 0);

    return times.length > 0 ? Math.min(...times) : 0;
  } catch { return null; }
}

/** 文件夹里最新的修改时间（含自己）；翻太多或翻不动返回 Infinity（当成在用）。 */
export function newestMtime(p) {
  let newest = 0; let seen = 0;
  const stack = [p];

  while (stack.length > 0) {
    const cur = stack.pop();
    let st;

    try { st = fs.lstatSync(cur); } catch { return Infinity; }

    newest = Math.max(newest, st.mtimeMs);

    if (++seen > SCAN_MAX) return Infinity;
    if (st.isDirectory()) {
      try { for (const n of fs.readdirSync(cur)) stack.push(path.join(cur, n)); } catch { return Infinity; }
    }
  }

  return newest;
}

/** 挑出要删的（纯函数，测试用）。entries：[{name, birth, newest, dir}] */
export function pickTargets(entries, { now, dshStart }) {
  return entries.filter((e) => {
    if (LEFTOVER_RE.test(e.name)) return true;
    if (DSH_RE.test(e.name)) return e.dir && dshStart !== null && (dshStart === 0 || e.birth < dshStart);

    return now - e.newest > OLD_MS;
  });
}

const freeBytes = (dir) => {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return 0; }
};

/** 第一层每一项：名字、建的时间、最新修改时间（DSH 那类按启动时间判断，不用翻里面；别的文件夹翻一遍看最新的文件）。 */
function scanEntries(dir) {
  const entries = [];
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    try {
      const st = fs.lstatSync(p);
      const shallow = DSH_RE.test(name) || LEFTOVER_RE.test(name) || !st.isDirectory();
      entries.push({ name, birth: st.birthtimeMs, newest: shallow ? st.mtimeMs : newestMtime(p), dir: st.isDirectory() });
    } catch { /* 刚好没了 */ }
  }
  return entries;
}

/** 删一项：先改名（改不了 = 里面有文件开着，整个跳过，不删一半），再删。返回 true 删掉了。 */
function removeOne(dir, name, now) {
  const from = path.join(dir, name);
  const to = LEFTOVER_RE.test(name) ? from : `${from}.clean-${now}`;
  try { if (to !== from) fs.renameSync(from, to); } catch { return false; }
  try { fs.rmSync(to, { recursive: true, force: true, maxRetries: 2 }); return true; } catch { return false; }
}

export function cleanTemp({ dir = process.env.TEMP || os.tmpdir(), dry = false, now = Date.now(), dshStart = dshStartedAt() } = {}) {
  const targets = pickTargets(scanEntries(dir), { now, dshStart });
  const before = freeBytes(dir);
  const removed = dry ? targets.length : targets.filter((t) => removeOne(dir, t.name, now)).length;
  const dshCount = targets.filter((t) => DSH_RE.test(t.name)).length;
  const freedGB = dry ? 0 : Math.max(0, (freeBytes(dir) - before) / 1024 ** 3);
  return { removed, inUse: targets.length - removed, dsh: dshCount, other: targets.length - dshCount, freedGB, dshKnown: dshStart !== null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dry = process.argv.includes('--dry');
  const r = cleanTemp({ dry });
  console.log(`[clean-temp] ${dry ? '（只数不删）' : ''}删了 ${r.removed} 个（DSH 残留 ${r.dsh}、7 天没动的 ${r.other}），正在用的跳过 ${r.inUse} 个，腾出约 ${r.freedGB.toFixed(1)}GB${r.dshKnown ? '' : '；问不到 DSH 启动时间，DSH 残留这次没删'}`);
}
