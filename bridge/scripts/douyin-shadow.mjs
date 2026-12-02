// 抖音新层影子（只读）。她照常用插件刷，这里在自己的后台页签里跟着打开同一条，只记数字到 logs/douyin-shadow.jsonl。
// 用法：node scripts/douyin-shadow.mjs [--count N] [--no-watch]
//   --count N   跟 N 条就停（不给就一直跟，Ctrl+C 停）
//   --no-watch  不下载视频、不走新眼睛
// 端口读 config.json 的 douyin.fishPort，没有就用插件 control/browser.json 里的端口。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runShadow } from '../src/douyin/shadow.js';
import { watchNumbers } from '../src/douyin/watch.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const count = Number(args[args.indexOf('--count') + 1]) || Infinity;
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
let port = Number(config?.douyin?.fishPort) || 0;
if (!port) try { port = Number(JSON.parse(fs.readFileSync(path.join(os.homedir(), '.dsh', 'douyin-browser', 'control', 'browser.json'), 'utf8')).port) || 0; } catch { /* 下面报 */ }
if (!port) { console.error('不知道专用 Edge 的端口'); process.exit(1); }
const pluginState = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'state');
const abort = new AbortController();
process.on('SIGINT', () => abort.abort());
await runShadow({ port, pluginState, log: path.join(ROOT, 'logs', 'douyin-shadow.jsonl'), watch: args.includes('--no-watch') ? null : watchNumbers, stopAt: count, signal: abort.signal });
