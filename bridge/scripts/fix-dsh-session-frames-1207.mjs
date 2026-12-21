// 2026-12-07 补救：migrate-dsh-sessions-e-to-d.mjs 把整份存档压成了一个 zstd 帧，DSH 要求「第一帧恰好是会话头那一行」，
// 于是报 corrupt Zstandard session log。这里从备份的原文件出发：只把第一帧换成改了 cwd 的新头，后面的帧原字节照抄。
// 用法：node scripts/fix-dsh-session-frames-1207.mjs --backup <备份目录> --dsh <.dsh 目录> [--apply]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const FROM = 'E:\\qq-bridge';
const TO = 'D:\\qq-bridge';
const MAGIC = 0xfd2fb528;

/** 第一帧有多少字节（按 zstd 帧格式数：帧头 + 各块 + 可选校验）。 */
export function firstFrameLength(buf) {
  if (buf.readUInt32LE(0) !== MAGIC) throw new Error('不是 zstd 帧');
  const fhd = buf[4];
  const fcsFlag = fhd >> 6;
  const single = (fhd >> 5) & 1;
  const checksum = (fhd >> 2) & 1;
  const dictFlag = fhd & 3;
  let pos = 5 + (single ? 0 : 1) + [0, 1, 2, 4][dictFlag] + [single ? 1 : 0, 2, 4, 8][fcsFlag];
  for (;;) {
    const bh = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16);
    const last = bh & 1;
    const type = (bh >> 1) & 3;
    const size = bh >> 3;
    if (type === 3) throw new Error('保留块类型');
    pos += 3 + (type === 1 ? 1 : size);
    if (last) break;
  }
  return pos + (checksum ? 4 : 0);
}

export function rebuild(orig) {
  const n = firstFrameLength(orig);
  const headText = zlib.zstdDecompressSync(orig.subarray(0, n)).toString('utf8');
  const line = headText.replace(/\n$/, '');
  if (line.includes('\n')) throw new Error('原第一帧不止一行');
  const head = JSON.parse(line);
  if (head.type !== 'session') throw new Error('原第一帧不是会话头');
  if (!String(head.cwd).startsWith(FROM)) return null;
  head.cwd = TO + head.cwd.slice(FROM.length);
  const newHead = JSON.stringify(head) + (headText.endsWith('\n') ? '\n' : '');
  const out = Buffer.concat([zlib.zstdCompressSync(Buffer.from(newHead, 'utf8')), orig.subarray(n)]);
  // 核对：新第一帧恰好是新头；整份解开后除头一行外和原来一字不差
  const n2 = firstFrameLength(out);
  if (zlib.zstdDecompressSync(out.subarray(0, n2)).toString('utf8') !== newHead) throw new Error('新第一帧不对');
  const a = zlib.zstdDecompressSync(orig).toString('utf8');
  const b = zlib.zstdDecompressSync(out).toString('utf8');
  if (a.slice(headText.length) !== b.slice(newHead.length)) throw new Error('后面的内容变了');
  if (!out.subarray(n2).equals(orig.subarray(n))) throw new Error('后面的帧字节变了');
  return out;
}

function main() {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const backup = arg('--backup');
  const dsh = arg('--dsh');
  const apply = process.argv.includes('--apply');
  const st = { ok: 0, skip: 0, err: [] };
  for (const dir of fs.readdirSync(path.join(backup, 'sessions'))) {
    const target = path.join(dsh, 'sessions', '--D-' + dir.slice('--E-'.length));
    for (const s of fs.readdirSync(path.join(backup, 'sessions', dir))) {
      try {
        const src = path.join(backup, 'sessions', dir, s, 'session.v4.jsonl.zstd');
        if (!fs.existsSync(src)) { st.skip++; continue; }
        const out = rebuild(fs.readFileSync(src));
        if (!out) { st.skip++; continue; }
        const dst = path.join(target, s, 'session.v4.jsonl.zstd');
        if (!fs.existsSync(path.dirname(dst))) throw new Error('目标文件夹不在');
        if (apply) { fs.writeFileSync(dst + '.tmp', out); fs.renameSync(dst + '.tmp', dst); }
        st.ok++;
      } catch (e) { st.err.push(`${dir}/${s}：${e.message}`); }
    }
  }
  console.log(`${apply ? '已写' : '试算'}：好 ${st.ok}，跳过 ${st.skip}，出错 ${st.err.length}`);
  for (const e of st.err.slice(0, 10)) console.log('  ' + e);
  process.exitCode = st.err.length ? 1 : 0;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) main();
