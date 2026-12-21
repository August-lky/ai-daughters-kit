// 候潮岛的工具（2026-11-21 老大批：「等她们吃完晚饭收拾好后让她们去岛上看看」）：给姐妹俩的框架当一个本地 MCP 服务。
// 只做一件事：按 --who 读她自己的居民钥匙（src/houchao-key.mjs），放进环境变量，
// 再把候潮自带的本地转发小程序（D:\houchao-city\bin\houchao-stdio.mjs）跑起来。钥匙只在这里和进程环境里，不进提示词、不进会话。
// 用法：node mcp-houchao.mjs --who fish|sister（妹妹的 DSH 配置、姐姐的 mcp.json 各挂一份）。岛的地址默认见 houchao-key.mjs（2026-12-01 起是服务器 https://houchao.example.com），HOUCHAO_URL 可换。
import { pathToFileURL } from 'node:url';
import { HOUCHAO_HOME, HOUCHAO_URL, houchaoKey } from './houchao-key.mjs';

const who = process.argv[process.argv.indexOf('--who') + 1];

if (who !== 'fish' && who !== 'sister' && who !== 'sanmei') { process.stderr.write('mcp-houchao：--who 要写 fish、sister 或 sanmei\n'); process.exit(2); } // 12-16 白珑上岛（跟妹妹、姐姐同一家）

const key = houchaoKey(who);

if (!key) { process.stderr.write(`mcp-houchao：读不到 ${who} 的居民钥匙\n`); process.exit(2); }

process.env.HOUCHAO_URL = HOUCHAO_URL;
process.env.HOUCHAO_KEY = key;
await import(pathToFileURL(`${HOUCHAO_HOME}/bin/houchao-stdio.mjs`).href);
