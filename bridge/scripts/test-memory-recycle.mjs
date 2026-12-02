// 轻量记忆的回收站（2026-10-30 老大同意；src/memory-recycle.js、bridge.js 的 /api/socialV2/memory-clear 和 memory-remove、
// daughters-data.js 的 memoryRecycle）。全在临时目录里：端到端那段走 audit-bridge-harness（假网关、临时 ROOT），
// 不碰真的 state/social-v2.json、不碰活的桥接。里面的名字和话都是编的。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { RECYCLE_KEEP, RECYCLE_NOTE, countRemoved, createMemoryRecycle, listRecycle, readRecycle } from '../src/memory-recycle.js';
import { createDaughtersData } from '../src/daughters-data.js';
import { createBrains } from '../src/brains.js';
import { bridgeHarness } from './audit-bridge-harness.mjs';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-recycle-test-')); tmpDirs.push(d); return d; };
const T0 = Date.UTC(2026, 9, 30, 4, 0, 0); // 北京时间 10-30 12:00

// ① 存一份：内容原样、断开引用、北京时间文件名；空的不存
{
  const dir = path.join(tmp(), 'memory-recycle');
  let now = T0 + 3 * 3600e3; // 本机快 3 小时
  const r = createMemoryRecycle({ dir, now: () => now, skewMs: () => 3 * 3600e3 });
  const topics = [{ text: '周末去爬山', at: 1 }];
  const impressions = { 'group:456': { 阿明: { traits: ['爱吃辣'], interactionCount: 3 } }, 'private:123': { 小红: { traits: ['画画'] } } };
  const out = r.put({ action: 'clear', key: 'group:456', category: 'all', removed: { activeTopics: topics, pendingThoughts: [], memberImpressions: impressions } });
  assert.equal(out.file, '20261030-120000-000.json', '文件名是北京时间');
  assert.deepEqual(out.counts, { activeTopics: 1, pendingThoughts: 0, memberImpressions: 2 });
  topics.length = 0; impressions['group:456'] = {}; // 原对象清空后，存下的那份还在
  const back = readRecycle(dir, out.file);
  assert.equal(back.removed.activeTopics[0].text, '周末去爬山');
  assert.deepEqual(back.removed.memberImpressions['group:456'].阿明.traits, ['爱吃辣']);
  assert.equal(back.action, 'clear');
  assert.equal(back.key, 'group:456');
  assert.equal(back.atBj, '2026-10-30 12:00:00');
  assert.equal(r.put({ action: 'clear', key: 'group:456', removed: { activeTopics: [], pendingThoughts: [], memberImpressions: {} } }), null, '什么都没有就不存');
  // 同一毫秒两份不互相覆盖
  const a = r.put({ action: 'remove', key: 'k', category: 'activeTopic', removed: { activeTopics: [{ text: 'a' }] } });
  const b = r.put({ action: 'remove', key: 'k', category: 'activeTopic', removed: { activeTopics: [{ text: 'b' }] } });
  assert.notEqual(a.file, b.file);
  assert.equal(readRecycle(dir, b.file).removed.activeTopics[0].text, 'b');
  assert.equal(readRecycle(dir, '../social-v2.json'), null, '只认回收站自己的文件名');
  assert.ok(!fs.readdirSync(dir).some((n) => n.endsWith('.tmp')), '没留半截临时文件');
  assert.deepEqual(countRemoved({}), { activeTopics: 0, pendingThoughts: 0, memberImpressions: 0 });
  ok('存一份：内容原样、跟原对象断开、北京时间文件名；空的不存；同一毫秒不覆盖');
}

// ② 留 30 份：旧的自动删；list 新的在前、只给条数不给正文
{
  const dir = path.join(tmp(), 'memory-recycle');
  let now = T0;
  // 2026-10-31 老大定留 30 天（见 test-recycle-bin）；份数上限从 30 放宽成 500 当保险，这里显式给 keep: 30 照旧测「超出上限删最旧的」
  const r = createMemoryRecycle({ dir, now: () => now, keep: 30 });
  for (let i = 0; i < 35; i += 1) { r.put({ action: 'remove', key: 'group:456', category: 'pendingThought', removed: { pendingThoughts: [{ text: `想说的第 ${i} 句` }] } }); now += 60e3; }
  const names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  assert.equal(RECYCLE_KEEP, 500, '默认份数上限放宽成 500（30 天才是真正的期限）');
  assert.equal(names.length, 30, '只留 30 份');
  assert.equal(readRecycle(dir, names[0]).removed.pendingThoughts[0].text, '想说的第 5 句', '最旧的 5 份删掉了');
  const list = listRecycle(dir, { limit: 3 });
  assert.equal(list.length, 3);
  assert.equal(list[0].file, names.at(-1), '新的在前');
  assert.deepEqual(list[0].counts, { activeTopics: 0, pendingThoughts: 1, memberImpressions: 0 });
  assert.ok(!JSON.stringify(list).includes('想说的第'), 'list 不带正文');
  assert.deepEqual(listRecycle(path.join(dir, 'nope')), [], '没有回收站就是空的');
  ok('留 30 份，旧的自动删；列表新的在前、只给条数不带正文');
}

// ③ 控制台只读数据：daughters-data 的 memoryRecycle（号码打码）
{
  const root = tmp();
  const stateDir = path.join(root, 'state');
  const r = createMemoryRecycle({ dir: path.join(stateDir, 'memory-recycle'), now: () => T0 });
  r.put({ action: 'clear', key: 'group:987654321', category: 'all', removed: { activeTopics: [{ text: '私密话题-x1' }] } });
  const data = createDaughtersData({ brains: createBrains(root), stateDir, sisterStateDir: path.join(root, 'sister-state'), feiyuMoodFile: path.join(root, 'no-mood.json'), memoryPort: 1, douyinCdpPort: 1 });
  const v = data.memoryRecycle();
  assert.equal(v.ok, true);
  assert.equal(v.total, 1);
  assert.equal(v.keep, RECYCLE_KEEP);
  assert.equal(v.list[0].key, 'group:•••••4321', '号码打码只留末四位');
  assert.ok(!JSON.stringify(v).includes('私密话题'), '不带正文');
  const empty = createDaughtersData({ brains: createBrains(root), stateDir: path.join(root, 'empty'), sisterStateDir: path.join(root, 'sister-state'), memoryPort: 1, douyinCdpPort: 1 }).memoryRecycle();
  assert.equal(empty.ok, true);
  assert.equal(empty.total, 0);
  assert.equal(empty.note, '回收站是空的');
  ok('控制台只读数据：能看到回收站里有几份、各清了什么类、几条，号码打码、不带正文');
}

// ④ 端到端：memory-clear / memory-remove 先挪进回收站再清，返回里告诉她
{
  const h = await bridgeHarness();
  const server = h.startConsoleServer();
  try {
    if (!server.listening) await new Promise((resolve) => { server.once('listening', resolve); });
    const port = server.address().port;
    const call = (p, body) => new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { 'content-type': 'application/json', 'x-console-token': 'fixture-console-token' } }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(data) }); } catch { resolve({ status: res.statusCode, body: data }); } });
      });
      req.on('error', reject);
      req.setTimeout(5000, () => req.destroy(new Error('request hung')));
      req.end(JSON.stringify(body));
    });
    const recycleDir = path.join(h.temp, 'state', 'memory-recycle');
    const files = () => (fs.existsSync(recycleDir) ? fs.readdirSync(recycleDir).filter((n) => n.endsWith('.json')).sort() : []);
    const g = h.getSocialV2State('group:456');
    const p = h.getSocialV2State('private:123');
    g.activeTopics = [{ text: '周末去爬山', at: 1 }, { text: '新出的游戏', at: 2 }];
    g.pendingThoughts = [{ text: '想问阿明辣不辣', at: 3 }];
    g.memberImpressions = { 阿明: { traits: ['爱吃辣'], interactionCount: 3 } };
    p.memberImpressions = { 阿明: { traits: ['私聊里也聊过'] }, 小红: { traits: ['画画'] } };
    p.activeTopics = [{ text: '私聊的话题', at: 4 }];

    // 删一条话题
    const rm = await call('/api/socialV2/memory-remove', { key: 'group:456', category: 'activeTopic', content: '新出的游戏' });
    assert.equal(rm.status, 200, JSON.stringify(rm.body));
    assert.equal(rm.body.recycled, true);
    assert.equal(rm.body.note, RECYCLE_NOTE);
    assert.deepEqual(g.activeTopics.map((t) => t.text), ['周末去爬山']);
    assert.equal(files().length, 1);
    const f1 = readRecycle(recycleDir, files()[0]);
    assert.equal(f1.action, 'remove');
    assert.deepEqual(f1.removed.activeTopics.map((t) => t.text), ['新出的游戏']);

    // 删一个人的印象：所有会话里的都存下来
    const rmi = await call('/api/socialV2/memory-remove', { key: 'group:456', category: 'memberImpression', target: '阿明' });
    assert.equal(rmi.body.recycled, true);
    const f2 = readRecycle(recycleDir, files().at(-1));
    assert.deepEqual(Object.keys(f2.removed.memberImpressions).sort(), ['group:456', 'private:123']);
    assert.deepEqual(f2.removed.memberImpressions['private:123'].阿明.traits, ['私聊里也聊过']);
    assert.ok(!('阿明' in g.memberImpressions) && !('阿明' in p.memberImpressions), '照常删掉');

    // 没匹配到：不存、告诉她没删
    const miss = await call('/api/socialV2/memory-remove', { key: 'group:456', category: 'pendingThought', content: '没有这句' });
    assert.equal(miss.body.ok, true);
    assert.equal(miss.body.recycled, false);
    assert.equal(files().length, 2);

    // 全清：这个会话的话题、想说的话 + 所有会话的印象，原样进回收站，然后照常清
    g.memberImpressions = { 老王: { traits: ['爱下棋'] } };
    const clr = await call('/api/socialV2/memory-clear', { key: 'group:456' });
    assert.equal(clr.status, 200, JSON.stringify(clr.body));
    assert.equal(clr.body.category, 'all');
    assert.equal(clr.body.recycled, true);
    assert.equal(clr.body.note, '已经挪进回收站，想找回来跟老大说一声就行');
    const f3 = readRecycle(recycleDir, files().at(-1));
    assert.equal(f3.action, 'clear');
    assert.equal(f3.category, 'all');
    assert.deepEqual(f3.removed.activeTopics.map((t) => t.text), ['周末去爬山']);
    assert.deepEqual(f3.removed.pendingThoughts.map((t) => t.text), ['想问阿明辣不辣']);
    assert.deepEqual(f3.removed.memberImpressions['group:456'].老王.traits, ['爱下棋']);
    assert.deepEqual(f3.removed.memberImpressions['private:123'].小红.traits, ['画画']);
    assert.deepEqual(f3.counts, { activeTopics: 1, pendingThoughts: 1, memberImpressions: 2 });
    assert.equal(f3.removed.activeTopics.some((t) => t.text === '私聊的话题'), false, '别的会话的话题不归这次清');
    // 桥接跑在 VM 里，数组 / 对象的原型跟这边不是同一个，按长度比
    assert.equal(g.activeTopics.length, 0);
    assert.equal(g.pendingThoughts.length, 0);
    assert.equal(Object.keys(g.memberImpressions).length, 0);
    assert.equal(Object.keys(p.memberImpressions).length, 0);
    assert.deepEqual(p.activeTopics.map((t) => t.text), ['私聊的话题'], '别的会话的话题照旧');

    // 本来就空：不存
    const again = await call('/api/socialV2/memory-clear', { key: 'group:456', category: 'activeTopic' });
    assert.equal(again.body.recycled, false);
    assert.equal(files().length, 3);

    // 回收站写不进去：不清（东西不能真丢）
    fs.rmSync(recycleDir, { recursive: true, force: true });
    fs.writeFileSync(recycleDir, '占住这个名字，目录建不起来');
    g.pendingThoughts = [{ text: '这句不能丢', at: 5 }];
    const fail = await call('/api/socialV2/memory-clear', { key: 'group:456', category: 'pendingThought' });
    assert.equal(fail.status, 500);
    assert.equal(fail.body.ok, false);
    assert.match(fail.body.error, /这次没清/);
    assert.deepEqual(g.pendingThoughts.map((t) => t.text), ['这句不能丢'], '没存进回收站就不清');
    const failRm = await call('/api/socialV2/memory-remove', { key: 'group:456', category: 'pendingThought', content: '这句不能丢' });
    assert.equal(failRm.status, 500);
    assert.match(failRm.body.error, /这次没删/);
    assert.equal(g.pendingThoughts.length, 1);
    ok('端到端：删一条 / 删印象 / 全清都先原样挪进回收站再清，返回告诉她；没东西不存；回收站写不进去就不清');
  } finally {
    await new Promise((resolve) => { server.close(resolve); });
    await h.close();
  }
}

// ⑤ 工具说明告诉她会挪进回收站
{
  const src = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
  assert.match(src, /删掉的那条会先挪进回收站，想找回来跟老大说一声就行/);
  assert.match(src, /清掉的东西会先原样挪进回收站，想找回来跟老大说一声就行/);
  ok('qq_memory_remove / qq_memory_clear 的说明里写了回收站');
}

for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
console.log(`\n记忆回收站：${passed} 组全部通过`);
