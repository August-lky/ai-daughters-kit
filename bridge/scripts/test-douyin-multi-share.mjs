// 抖音自主观看：一条视频分享给多个人的决策校验（只测纯函数，不开浏览器、不碰真状态）。
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const plugin = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'api-agent.mjs');
const { parseWatchDecision } = await import(pathToFileURL(plugin).href);

const id = (c) => `conv:${c.repeat(64)}`;
const A = id('a'), B = id('b'), STRANGER = id('c');
const shareContext = { enabled: true, paused: false, dailyRemaining: 5, hourlyRemaining: 5, recipients: [{ id: A, name: '甲' }, { id: B, name: '乙' }] };
const base = { action: 'share', reason: '想给他们看', topics: [], reflection: '看完了，想分享' };
const parse = (x) => parseWatchDecision({ ...base, ...x }, { shareContext });

const two = parse({ recipientIds: [A, B] });
assert.deepEqual(two.recipientIds, [A, B], '两个人都留着');
assert.equal(two.recipientId, A, '旧字段留第一个');
assert.deepEqual(parse({ recipientIds: [A, A, B] }).recipientIds, [A, B], '重复的去掉');

const one = parse({ recipientId: B });
assert.equal(one.recipientId, B, '只填一个的老写法照常');
assert.equal(one.recipientIds, undefined);

assert.throws(() => parse({ recipientIds: [A, STRANGER] }), /许可好友/, '名单外的一个都不行');
assert.throws(() => parse({ recipientIds: [] }), /许可好友/, '空名单不算选了人');
assert.equal(parseWatchDecision({ ...base, action: 'skip', recipientIds: [A] }, { shareContext }).recipientIds, undefined, '不是分享，多写的名单丢掉，不让这一拍失败');

console.log('抖音多人分享：7 项通过');
