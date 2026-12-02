// 2026-11-25：DSH 0.34（核心 0.2.2-rc.5）起核心打成一个 asar（%APPDATA%\dsh-tauri\dependencies\dsh\deepseek-harness-pkg-windows.asar），
// 不再是散文件，所以本机补丁要改进 asar 里。做法：被改的那个文件追加到数据区末尾，只改头里这一项的 offset/size/integrity，
// 其他文件的数据一个字节不动（asar 的 offset 是相对数据区起点的，头变长不影响别的项）。
// 本机这份 DSH Tauri.exe 的 Electron fuse 里「内嵌 asar 完整性校验」是关的，integrity 照样按 asar 规则重算填好。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const BLOCK = 4 * 1024 * 1024;

export const DEFAULT_ASAR = path.join(process.env.APPDATA || '', 'dsh-tauri', 'dependencies', 'dsh', 'deepseek-harness-pkg-windows.asar');

export function readHeader(asarPath) {
  const fd = fs.openSync(asarPath, 'r');

  try {
    const pre = Buffer.alloc(16);
    fs.readSync(fd, pre, 0, 16, 0);
    const headerSize = pre.readUInt32LE(4);
    const strLen = pre.readUInt32LE(12);
    const hb = Buffer.alloc(strLen);
    fs.readSync(fd, hb, 0, strLen, 16);

    return { header: JSON.parse(hb.toString('utf8')), base: 8 + headerSize, size: fs.fstatSync(fd).size };
  } finally {
    fs.closeSync(fd);
  }
}

function entryOf(header, inner) {
  let node = header;

  for (const part of inner.split('/')) {
    node = node?.files?.[part];
  }

  if (!node || node.files || node.unpacked || node.link) throw new Error(`asar 里没有这个普通文件：${inner}`);

  return node;
}

export function readEntry(asarPath, inner) {
  const { header, base } = readHeader(asarPath);
  const node = entryOf(header, inner);
  const buf = Buffer.alloc(node.size);
  const fd = fs.openSync(asarPath, 'r');

  try {
    fs.readSync(fd, buf, 0, node.size, base + Number(node.offset));
  } finally {
    fs.closeSync(fd);
  }

  return buf;
}

function integrityOf(buf) {
  const blocks = [];

  for (let i = 0; i < buf.length; i += BLOCK) blocks.push(crypto.createHash('sha256').update(buf.subarray(i, i + BLOCK)).digest('hex'));

  return { algorithm: 'SHA256', hash: crypto.createHash('sha256').update(buf).digest('hex'), blockSize: BLOCK, blocks };
}

/** 把 inner 换成 content，整份写到 outPath（原文件不动）。 */
export function writeWithEntry(asarPath, inner, content, outPath) {
  const { header, base, size } = readHeader(asarPath);
  const node = entryOf(header, inner);
  const dataSize = size - base;

  node.offset = String(dataSize);
  node.size = content.length;
  node.integrity = integrityOf(content);

  const str = Buffer.from(JSON.stringify(header), 'utf8');
  const payload = Math.ceil((4 + str.length) / 4) * 4;
  const hb = Buffer.alloc(4 + payload);
  hb.writeUInt32LE(payload, 0);
  hb.writeUInt32LE(str.length, 4);
  str.copy(hb, 8);
  const pre = Buffer.alloc(8);
  pre.writeUInt32LE(4, 0);
  pre.writeUInt32LE(hb.length, 4);

  const src = fs.openSync(asarPath, 'r');
  const dst = fs.openSync(outPath, 'w');

  try {
    fs.writeSync(dst, pre);
    fs.writeSync(dst, hb);
    const chunk = Buffer.alloc(8 * 1024 * 1024);

    for (let pos = base; pos < size;) {
      const n = fs.readSync(src, chunk, 0, Math.min(chunk.length, size - pos), pos);

      if (n <= 0) throw new Error('读 asar 数据区中途断了');

      fs.writeSync(dst, chunk, 0, n);
      pos += n;
    }

    fs.writeSync(dst, content);
  } finally {
    fs.closeSync(src);
    fs.closeSync(dst);
  }
}
