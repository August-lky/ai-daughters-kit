// 看过的未读折起来（2026-11-06 她的信 M29 / M38）。纯函数 + 接线核对，不起桥接。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { splitShown, foldNote, keepShown } from '../src/wake-fold.js';

const m = (seq) => ({ seq, text: `第${seq}条` });
const unread = [m(1), m(2), m(3), m(4)];
const { folded, fresh } = splitShown(unread, new Set([1, 2]));
assert.deepEqual(folded.map((x) => x.seq), [1, 2]);
assert.deepEqual(fresh.map((x) => x.seq), [3, 4], '没看过的照旧整条给');
assert.deepEqual(splitShown(unread, null).fresh.length, 4, '没记录就全给（换了会话退回这样）');
assert.deepEqual(splitShown([{ text: '没 seq' }], [undefined]).fresh.length, 1, '没 seq 的不折');
const note = foldNote(folded);
assert.deepEqual([note.count, note.fromSeq, note.toSeq], [2, 1, 2]);
assert.match(note.note, /看过了/); assert.match(note.note, /qq_get_unread_messages/, '想再看读得到');
assert.equal(foldNote([]), null);
assert.deepEqual(keepShown(new Set([1, 9]), unread), [1], '标了已读的不再记');

const src = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
assert.match(src, /const \{ folded, fresh \} = v2ToolEnabled\('getUnread'\) \? splitShown\(st\.unread, st\.shownSeqs\)/, '快照用它');
assert.match(src, /readThroughSeqV2\(st, \[\.\.\.folded, \.\.\.packet\.messages, \.\.\.packet\.recent\]\)/, '折起来的也算给过她，能一次标到最新');
assert.match(src, /\.\.\.\(wakeSnapshot\.foldedMessages \|\| \[\]\)/, '投递成功后折的也记回执');
assert.match(src, /st\.shownSeqs = new Set\(\); \/\/ 换了会话/, '换会话清掉');
assert.match(src, /shownSeqs: keepShown\(st\.shownSeqs, st\.unread\)/, '存盘，重启不重新整条给');
assert.match(src, /fresh\.slice\(0, maxUnread\)/, '名额只算没看过的，不会被旧的占满');
assert.ok(!JSON.stringify(Object.defineProperty({ a: 1 }, 'foldedMessages', { value: [1] })).includes('foldedMessages'), '折起来的原文不进快照');
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
assert.match(src, /ownerPresenceLine\(ROOT, 'fish', Date\.now\(\), \{ said: ownerSaidRowsV2\(\) \}\)/); assert.match(sister, /ownerPresenceLine\(path\.join\(HERE, '\.\.'\), 'sister', Date\.now\(\), \{ said: ownerSaidNow\(\) \}\)/, '两边都带老爹那一行（2026-11-11 根治 A：带各处说过话的时间）');
assert.match(sister, /habitLine \+ presenceLine \+/);
console.log('全部通过：test-wake-fold');
