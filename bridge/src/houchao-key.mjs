// 候潮岛的居民钥匙（2026-11-21）：mcp-houchao.mjs（她的 city_ 工具）和 houchao-link.js（岛上的经历接回家里）都从这里读。
// 文件 D:\houchao-city\data\island-key-<meimei|jiejie>.txt 是两行：「居民：妹妹」「钥匙（只显示这一次……）：<钥匙>」，取「钥匙」那行冒号后面的；只有一行就整行当钥匙。
// 钥匙只进程序和进程环境，不进提示词、不进会话、不写日志。
import fs from 'node:fs';

export const HOUCHAO_HOME = process.env.HOUCHAO_HOME || 'D:/houchao-city';
// 2026-12-01 老大：岛搬到服务器上，本地 127.0.0.1:3218 停了不再起；钥匙跟着数据库一起搬过去，不用换。
export const HOUCHAO_URL = process.env.HOUCHAO_URL || 'https://houchao.example.com';
const FILE = Object.freeze({ fish: 'island-key-meimei.txt', sister: 'island-key-jiejie.txt', sanmei: 'island-key-sanmei.txt' }); // 12-16 白珑上岛（跟妹妹、姐姐同一家）

/** 她的钥匙；读不到是 ''。 */
export function houchaoKey(who, home = HOUCHAO_HOME) {
  const file = FILE[who];

  if (!file) return '';

  try {
    const lines = fs.readFileSync(`${home}/data/${file}`, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const line = lines.find((l) => l.startsWith('钥匙')) ?? (lines.length === 1 ? lines[0] : '');

    return line.includes('：') ? line.slice(line.lastIndexOf('：') + 1).trim() : line;
  } catch { return ''; }
}
