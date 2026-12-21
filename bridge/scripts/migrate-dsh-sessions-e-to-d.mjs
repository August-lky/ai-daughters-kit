// ⚠️ 2026-12-07 别再用这个脚本改存档：它把整份压成一个 zstd 帧，DSH 要求第一帧恰好是会话头一行，会报 corrupt。
// 已经用 scripts/fix-dsh-session-frames-1207.mjs（只换第一帧、后面原字节照抄）从备份补救过；以后要改存档头照那个的办法。
// 2026-12-07 搬到新机器后：DSH 会话存档头里记着的工作目录还是 E:\qq-bridge\...，这台机器没有 E 盘，
// 续接旧会话时每一轮一开头就报「working-directory: directory does not exist」。
// 这里把存档头（session.v4.jsonl.zstd 第一行）和项目缓存（storages/session_projcache/sessions/*.json 的 identity.cwd）
// 里的 E:\qq-bridge 改成 D:\qq-bridge，并把会话文件夹从 --E-qq-bridge-...-- 挪到 --D-qq-bridge-...--。
// 只改工作目录这一处，聊天记录里提到的 E 盘路径是历史原话，不动。
// 用法：node scripts/migrate-dsh-sessions-e-to-d.mjs --root <.dsh 目录> [--apply]
//   不带 --apply 只数一遍、试改到内存里核对，不写盘。DSH 要先停掉再 --apply。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const FROM = String.raw`E:\qq-bridge`;
const TO = String.raw`D:\qq-bridge`;

export function fixCwd(cwd) {
  return typeof cwd === 'string' && cwd.startsWith(FROM) ? TO + cwd.slice(FROM.length) : null;
}

/** 改一份存档的头一行，返回新的压缩字节；头里不是 E 盘返回 null。 */
export function patchArchive(buf) {
  const text = zlib.zstdDecompressSync(buf).toString('utf8');
  const nl = text.indexOf('\n');
  const first = nl === -1 ? text : text.slice(0, nl);
  const head = JSON.parse(first);

  if (head.type !== 'session') throw new Error('第一行不是会话头');

  const cwd = fixCwd(head.cwd);

  if (!cwd) return null;

  head.cwd = cwd;
  const out = JSON.stringify(head) + (nl === -1 ? '' : text.slice(nl));
  const packed = zlib.zstdCompressSync(Buffer.from(out, 'utf8'));
  // 回读核对：除了头一行，其余一个字节都不能变
  const back = zlib.zstdDecompressSync(packed).toString('utf8');

  if (back !== out || back.slice(back.indexOf('\n')) !== text.slice(nl)) throw new Error('回读不一致');

  return { packed, from: JSON.parse(first).cwd, to: cwd };
}

export function patchProjcache(text) {
  const j = JSON.parse(text);
  const cwd = fixCwd(j?.record?.identity?.cwd);

  if (!cwd) return null;

  j.record.identity.cwd = cwd;

  return JSON.stringify(j, null, 2);
}

export function migrate(root, { apply = false, log = console.log } = {}) {
  const sessions = path.join(root, 'sessions');
  const stats = { dirs: 0, archives: 0, patched: 0, skipped: 0, cache: 0, errors: [] };

  for (const dir of fs.readdirSync(sessions).filter((d) => d.startsWith('--E-qq-bridge-'))) {
    stats.dirs++;
    const target = path.join(sessions, `--D-${  dir.slice('--E-'.length)}`);

    if (apply) fs.mkdirSync(target, { recursive: true });

    for (const s of fs.readdirSync(path.join(sessions, dir))) {
      const src = path.join(sessions, dir, s);
      const dst = path.join(target, s);

      try {
        if (fs.existsSync(dst)) { stats.skipped++; stats.errors.push(`${s}：D 盘那边已有同名，没动`); continue; }

        const arc = path.join(src, 'session.v4.jsonl.zstd');
        let res = null;

        if (fs.existsSync(arc)) { stats.archives++; res = patchArchive(fs.readFileSync(arc)); }

        if (res) stats.patched++;
        if (apply) {
          if (res) fs.writeFileSync(`${arc  }.tmp-e2d`, res.packed);

          fs.renameSync(src, dst);

          if (res) fs.renameSync(path.join(dst, 'session.v4.jsonl.zstd.tmp-e2d'), path.join(dst, 'session.v4.jsonl.zstd'));
        }
      } catch (error) { stats.errors.push(`${dir}/${s}：${error.message}`); }
    }

    if (apply) { try { fs.rmdirSync(path.join(sessions, dir)); } catch { /* 还有没挪走的，留着 */ } }
  }

  const pc = path.join(root, 'storages', 'session_projcache', 'sessions');

  if (fs.existsSync(pc)) {
    for (const f of fs.readdirSync(pc).filter((x) => x.endsWith('.json'))) {
      try {
        const out = patchProjcache(fs.readFileSync(path.join(pc, f), 'utf8'));

        if (!out) continue;

        stats.cache++;

        if (apply) { fs.writeFileSync(`${path.join(pc, f)  }.tmp`, out); fs.renameSync(`${path.join(pc, f)  }.tmp`, path.join(pc, f)); }
      } catch (error) { stats.errors.push(`缓存 ${f}：${error.message}`); }
    }
  }

  log(`${apply ? '已改' : '试数'}：文件夹 ${stats.dirs}，存档 ${stats.archives}，头里是 E 盘的 ${stats.patched}，跳过 ${stats.skipped}，项目缓存 ${stats.cache}，出错 ${stats.errors.length}`);

  for (const e of stats.errors.slice(0, 20)) log(`  ${  e}`);

  return stats;
}

if (import.meta.url === `file:///${process.argv[1].replaceAll('\\', '/')}`) {
  const i = process.argv.indexOf('--root');
  const root = i > 0 ? process.argv[i + 1] : path.join(process.env.USERPROFILE || '', '.dsh');
  const st = migrate(root, { apply: process.argv.includes('--apply') });
  process.exitCode = st.errors.length > 0 ? 1 : 0;
}
