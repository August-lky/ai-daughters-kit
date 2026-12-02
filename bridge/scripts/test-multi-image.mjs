// 一条消息很多张图（2026-11-10）：两姐妹一样的规矩。不碰真进程、不碰真数据、不联网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VIEW_BATCH, createLimiter, mapLimit, pageLine, viewPage } from '../src/multi-image.js';
import { eventImages, groupImageCap, imagesNote, planImages } from '../sister/sister.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

{
  assert.deepEqual(viewPage(12, undefined), { total: 12, start: 0, end: 9, nextFrom: 10 });
  assert.deepEqual(viewPage(12, 10), { total: 12, start: 9, end: 12, nextFrom: 0 });
  assert.deepEqual(viewPage(3, 1), { total: 3, start: 0, end: 3, nextFrom: 0 });
  assert.deepEqual(viewPage(12, 'x'), viewPage(12, 1), '填错了按第 1 张');
  assert.equal(viewPage(12, 99).start, 11, '超过总数给最后一张');
  assert.equal(pageLine(viewPage(3, 1)), '', '全看完了不多话');
  assert.match(pageLine(viewPage(12, 1)), /一共 12 张.*第 1～9 张.*from 填 10/);
  assert.match(pageLine(viewPage(12, 10)), /第 10～12 张/);
  ok('翻页：一次 9 张，from 接着看');
}

{
  let running = 0, peak = 0;
  const job = async (n) => { running += 1; peak = Math.max(peak, running); await wait(n % 2 ? 15 : 5); running -= 1; return n * 2; };
  const out = await mapLimit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 4, job);
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24], '结果按原来的顺序');
  assert.ok(peak <= 4, `同时最多 4 张：${peak}`);
  ok('并发：顺序不乱，不超过 4 张');
}

{
  const out = await mapLimit([1, 2, 3], 2, async (n) => { if (n === 2) throw new Error('坏了'); return n; }, { late: (x, i, e) => `失败${x}:${e?.message}` });
  assert.deepEqual(out, [1, '失败2:坏了', 3], '一张出错不连累别的');
  const slow = await mapLimit([1, 2, 3], 1, async (n) => { await wait(n === 1 ? 5 : 500); return n; }, { deadlineMs: 80, late: (x, i, e) => (e ? 'err' : `晚了${x}`) });
  assert.deepEqual(slow, [1, '晚了2', '晚了3'], '到点取到多少给多少');
  ok('出错和超时：只影响那一张');
}

{
  const limit = createLimiter(2);
  let running = 0, peak = 0;
  const results = await Promise.all([1, 2, 3, 4, 5].map((n) => limit(async () => { running += 1; peak = Math.max(peak, running); await wait(5); running -= 1; return n; })));
  assert.deepEqual(results, [1, 2, 3, 4, 5]);
  assert.equal(peak, 2);
  await assert.rejects(limit(async () => { throw new Error('x'); }), /x/, '出错照样往外抛');
  assert.equal(await limit(async () => 'next'), 'next', '出错后不卡住队列');
  ok('姐姐的下载排队：同时不超过上限');
}

{
  const event = { message: Array.from({ length: 12 }, (_, i) => ({ type: 'image', data: { file: `${i}.jpg`, url: `https://example.test/${i}.jpg` } })) };
  const refs = eventImages(event);
  assert.equal(refs.length, 12);
  assert.deepEqual([refs[0].idx, refs[0].of, refs[11].idx], [1, 12, 12], '记着是第几张');
  assert.equal(eventImages({ message: [event.message[0]] })[0].idx, undefined, '只有一张不多写');

  const withMid = refs.map((r) => ({ ...r, mid: 77 }));
  const plan = planImages(withMid, {}, VIEW_BATCH);
  assert.equal(plan.filter((p) => p.status === 'want').length, 9, '私聊和被叫到能看 9 张');

  let n = 0;
  const note = imagesNote(plan.map((p) => (p.status === 'want' ? { ...p, status: 'attached', n: (n += 1) } : p)), VIEW_BATCH);
  assert.match(note, /#77 一共 12 张，第 1、2、3 张这次没附.*from 填 1/, '没附的并成一句，写清怎么看');
  assert.equal((note.match(/这次没附/g) || []).length, 1, '不一行行重复');
  assert.match(note, /第 1 张附图 = #77 第 4\/12 张的图/, '附的图对得上第几张');
  ok('姐姐：一条 12 张，附 9 张，其余告诉她第几张');
}

{
  const calling = { calls: true, imgs: Array.from({ length: 12 }, () => ({})) };
  assert.equal(groupImageCap([calling], 6, 1), VIEW_BATCH, '叫她的那条很多张：看一批');
  assert.equal(groupImageCap([{ calls: true, imgs: [{}, {}] }], 6, 1), 2, '两张就两张');
  assert.equal(groupImageCap([{ imgs: Array.from({ length: 12 }, () => ({})) }], 6, 1), 1, '没人叫她：还是省着');
  ok('群里：被叫到看够，路过省着');
}

{
  const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const fish = src('src/mcp-snowluma-safe.js'), sister = src('sister/qq-mcp.mjs'), bridge = src('src/bridge.js');
  assert.ok(/async \(\{ key, messageId, token, from \}\)/.test(fish), '妹妹的工具能从第几张看');
  assert.ok(/async \(\{ messageId, from \}\)/.test(sister) && !sister.includes('refs.slice(0, 3)'), '姐姐的工具能从第几张看，不再只有前 3 张');
  assert.ok(bridge.includes("viewPage(media.length, url.searchParams.get('from'))"), '桥接按 from 取');
  assert.ok(bridge.includes('fetchMediaData(media.slice(page.start, page.end)'), '只取这一批');
  assert.ok(/mapLimit\(Array\.isArray\(mediaList\)/.test(bridge), '桥接同时取几张，不再一张接一张');
  assert.ok(src('src/image-shield.js').includes("action: 'busy'"), '疑似指令那道挡还是认不完不放行');
  ok('两边都接上，安全那道挡没动');
}

console.log(`\n一条消息多张图：${passed} 项通过`);
