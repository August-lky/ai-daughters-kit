// 测试用预加载（node --import）：工具进程读 config.json 时，把内存里的 videoTools.enabled 换成 VIDEO_TOOLS_TEST 指定的值。
// 只改读到的内容，不写文件，活的 config.json 一个字都不动。给 scripts/test-video-tools.mjs 真起两个工具进程看开关用。
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG = fileURLToPath(new URL('../../config.json', import.meta.url));
const enabled = process.env.VIDEO_TOOLS_TEST === 'on';
const social = ['social', 'social-post'].includes(process.env.VIDEO_TOOLS_TEST); // 2026-11-11 评论那套先上（social 档）
const post = process.env.VIDEO_TOOLS_TEST === 'social-post'; // 2026-11-12 发作品开关单独测（正式 config 开了 post，别让它混进别的档）
const real = fs.readFileSync;

fs.readFileSync = function readFileSync(file, ...rest) {
  const out = real.call(fs, file, ...rest);

  if (typeof file !== 'string' || path.resolve(file) !== CONFIG) return out;

  const config = JSON.parse(String(out).replace(/^\uFEFF/, ''));
  config.videoTools = { ...config.videoTools, enabled, social, post };
  const text = JSON.stringify(config);

  return rest[0] ? text : Buffer.from(text);
};

syncBuiltinESMExports();
