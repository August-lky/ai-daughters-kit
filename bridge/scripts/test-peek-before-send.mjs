// 插话发前看一眼（src/peek-before-send.js）：没新消息 / 一两句不相干的短话直接发；有人叫她、有人说了一样的、聊了好几句才给她看；两边都接上了
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { peekBeforeSend, peekHint, similarity } from '../src/peek-before-send.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

assert.equal(peekBeforeSend([], ['今晚吃火锅吧']), null);
assert.equal(peekBeforeSend(undefined, ['x']), null);
ok('没新消息：直接发');

assert.equal(peekBeforeSend([{ text: '哈哈' }], ['今晚吃火锅吧']), null);
assert.equal(peekBeforeSend([{ text: '哈哈' }, { text: '[图片]' }], ['今晚吃火锅吧']), null);
assert.equal(peekBeforeSend([{ text: '明天下午有人一起打球吗' }], ['今晚吃火锅吧']), null);
ok('一两句不相干的短话：直接发，不多花一轮');

const asked = peekBeforeSend([{ text: '小鲸鱼你呢', toMe: true }], ['今晚吃火锅吧']);
assert.ok(asked && asked.reasons.some((r) => /叫你/.test(r)));
ok('有人叫她 / 回她：给她看');

assert.ok(similarity('今晚吃火锅吧', '今晚吃火锅吧！') > 0.9);
assert.ok(similarity('今晚吃火锅', '明天去爬山') < 0.2);
const same = peekBeforeSend([{ text: '今晚吃火锅吧' }], ['今晚要不吃火锅吧']);
assert.ok(same && same.reasons.some((r) => /很像/.test(r)));
ok('有人已经说了差不多的：给她看');

const moved = peekBeforeSend([{ text: '你们看昨天那个比赛了吗' }, { text: '看了，最后那球太离谱了' }], ['今晚吃火锅吧']);
assert.ok(moved && moved.show.length === 2 && moved.reasons.length === 0);
const many = peekBeforeSend([{ text: '嗯' }, { text: '哦' }, { text: '好' }], ['今晚吃火锅吧']);
assert.ok(many);
ok('聊了好几句（话题可能变了）：给她看');

const long = peekBeforeSend(Array.from({ length: 9 }, (_, i) => ({ text: `第${i}条消息说点什么` })), ['x']);
assert.equal(long.show.length, 5);
assert.equal(long.show[4].text, '第8条消息说点什么');
ok('最多给最后 5 条');

assert.match(peekHint(3, '小房子里'), /小房子里又来了 3 条.*照发就再发一次.*想改就改.*不发也行/);
assert.match(peekHint(1, '群里', { voice: true }), /这条语音还没发出去/);
assert.doesNotMatch(peekHint(2), /应该|必须|别发/);
ok('提示只给事实，照发 / 改 / 不发她定');

// 两边都接上了（妹妹：所有发送口共用 preSendHoldV2；姐姐：直接写的行 + qq_send / qq_send_voice）
const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
assert.match(bridge, /const peek = groupPeekV2\(key, held, what\);/);
assert.match(bridge, /function groupPeekV2[\s\S]{0,400}startsWith\('group:'\)[\s\S]{0,200}peekHeldAtV2 \|\| 0\) < 120e3/);
assert.match(bridge, /newSinceThinking: peek\.show/);
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
assert.match(sister, /if \(peeked\.has\(s\.peer\)\) \{ peeked\.get\(s\.peer\)\.lines\.push\(s\.line\); continue; \}/);
assert.match(sister, /peekedGroup === gid \|\| Date\.now\(\) - \(g\.peekHeldAt \|\| 0\) < 120e3/);
assert.match(sister, /peekedGroup: gid \}\)/);
const mcp = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
assert.equal((mcp.match(/const peek = await peekGroup\(key, \[String\(text\)\]/g) || []).length, 2);
assert.match(mcp, /peekedTurn\.get\(key\) === since/);
ok('两边接上了，且最多多一轮（妹妹 2 分钟内不再压；姐姐那一次不再看、工具每回合每群只压一次）');

console.log(`\n${passed} 项通过`);
