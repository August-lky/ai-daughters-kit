// 2026-11-20 天气拉取：直连失败 5 秒后再试一次，还不行用 curl；HTTP 错误照旧抛。全用假的，不联网。
// 用法：node scripts/test-weather-retry.mjs
import assert from 'node:assert/strict';
import * as m from '../src/weather.mjs';
let n = 0;
assert.deepEqual(await m.getJson('x', { fetchImpl: async () => { n += 1; if (n < 2) throw new Error('fetch failed'); return { ok: 1 }; }, curlImpl: async () => { throw new Error('不该走到 curl'); }, waitMs: 1 }), { ok: 1 });
assert.equal(n, 2, '直连失败再试一次');
assert.deepEqual(await m.getJson('x', { fetchImpl: async () => { throw new Error('fetch failed'); }, curlImpl: async () => '{"c":1}', waitMs: 1 }), { c: 1 }, '两次都失败用 curl');
await assert.rejects(m.getJson('x', { fetchImpl: async () => { throw Object.assign(new Error('HTTP 500'), { httpStatus: 500 }); }, curlImpl: async () => '{}', waitMs: 1 }), /HTTP 500/, 'HTTP 错误不重试');
console.log('天气拉取重试：3 项通过');
