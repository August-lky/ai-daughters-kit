// 2026-11-21 候潮岛的经历接回家里（src/houchao-link.js）：第一次只记读到哪；进城、走路、说话、离开落到在哪 / 身体 / 最近做了什么；
// 家里那行、看一眼、每分钟报位置、在家里挪地方都认「人在候潮」；身体那边室内室外、在不在一块。假的岛（fetch 注入），只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHouchaoLink, factText, placeIndex } from '../src/houchao-link.js';
import { goTo, readWhere, reportWhere, placeText, homeLine, lookAround } from '../src/home.js';
import { envOf, togetherOf, physioFromMoment } from '../src/physio/shadow.js';
import { recentDoings } from '../src/sibling-now.js';

let n = 0;
const t = async (name, fn) => { await fn(); n += 1; console.log('ok', name); };
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'houchao-link-'));

  fs.mkdirSync(path.join(r, 'state'), { recursive: true });

  return r; };
/** 假的岛：facts 按 since 给。 */
const fakeIsland = (facts) => async (url) => {
  const since = Number(new URL(url).searchParams.get('since')) || 0;

  return { ok: true, json: async () => ({ ok: true, result: { version: 1, facts: facts.filter((f) => f.seq > since) } }) };
};
const moments = (root, who) => { try { return fs.readFileSync(path.join(root, '共享', '家', `动静-${who}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };

await t('地方名字认得出坐标（候潮的 world.ts + 3D 版 island-layout）', async () => {
  const idx = await placeIndex();

  assert.ok(idx.size >= 10, `认出 ${idx.size} 个地方`);
  const beach = [...idx.values()].find((p) => p.id === 'beach');

  assert.ok(beach && Number.isFinite(beach.x), '海滩有坐标');
});

await t('第一次只记读到哪，不补以前的；之后进城、走路、说话、离开都落到家里', async () => {
  const root = tmp(), facts = [{ seq: 3, type: 'said', at: 1, data: { place: '码头', heard_by: [] } }];
  const idx = await placeIndex();
  const beachName = [...idx.entries()].find(([, p]) => p.id === 'beach')[0];
  const link = createHouchaoLink({ root, who: 'fish', stateDir: path.join(root, 'state'), fetchImpl: fakeIsland(facts), key: () => 'k' });

  try {
    goTo(root, 'fish', 'living', { why: '待着', now: Date.now() - 3600e3 });
    assert.equal(await link.tick(), 0);
    assert.equal(moments(root, 'fish').filter((m) => m.kind === 'houchao').length, 0, '以前的不补');
    facts.push({ seq: 4, type: 'entered', at: 2, data: { place: '码头' } }, { seq: 5, type: 'moved', at: 3, data: { to: beachName, walked_m: 300 } }, { seq: 6, type: 'said', at: 4, data: { place: beachName, heard_by: ['姐姐'] } });
    assert.equal(await link.tick(), 3);
    const w = readWhere(root, 'fish');

    assert.equal(w.houchao.place, beachName); assert.equal(w.houchao.placeId, 'beach'); assert.ok(Number.isFinite(w.houchao.x));
    assert.equal(placeText(w), `候潮·${beachName}`);
    assert.match(homeLine(root, 'fish', Date.now()).text, new RegExp(`你在候潮·${beachName}`));
    assert.match(homeLine(root, 'sister', Date.now()).text, new RegExp(`妹妹在候潮·${beachName}`), '对方看到她在候潮');
    assert.match(lookAround(root, 'fish', Date.now()), /你这会儿在候潮/);
    const walk = moments(root, 'fish').find((m) => m.kind === 'houchao_walk');

    assert.equal(walk.minutes, 4); assert.equal(physioFromMoment(walk)[0].kind, 'walk', '身体当散步算');
    const doings = recentDoings(root, 'fish', { now: Date.now() + 1000 }).join(' / ');

    assert.match(doings, /去候潮了/); assert.match(doings, /在候潮走到/); assert.match(doings, /姐姐听到了/);
    // 每分钟报位置不把她拉回家；睡下算回家睡
    reportWhere(root, 'fish', 'idle', Date.now());
    assert.ok(readWhere(root, 'fish').houchao, '报位置照旧在候潮');
    facts.push({ seq: 7, type: 'left', at: 5, data: { place: beachName } });
    await link.tick();
    assert.equal(readWhere(root, 'fish').houchao, undefined, '离开了就回家');
    assert.match(recentDoings(root, 'fish', { now: Date.now() + 1000 }).join(' / '), /从候潮回来了/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

await t('走回灯塔家门口算回家；在家里挪地方也算回来了', async () => {
  const root = tmp(), facts = [];
  const link = createHouchaoLink({ root, who: 'sister', stateDir: path.join(root, 'state'), fetchImpl: fakeIsland(facts), key: () => 'k' });

  try {
    goTo(root, 'sister', 'living', { why: '待着', now: Date.now() - 3600e3 });
    await link.tick();
    facts.push({ seq: 1, type: 'entered', at: 1, data: { place: '码头' } });
    await link.tick();
    assert.ok(readWhere(root, 'sister').houchao);
    goTo(root, 'sister', 'kitchen', { why: '去厨房', now: Date.now() });
    assert.equal(readWhere(root, 'sister').houchao, undefined, '在家里挪地方 = 回来了');
    const idx = await placeIndex();
    const porch = [...idx.entries()].find(([, p]) => p.id === 'porch');

    if (porch) {
      facts.push({ seq: 2, type: 'entered', at: 2, data: { place: '码头' } }, { seq: 3, type: 'moved', at: 3, data: { to: porch[0], walked_m: 40 } });
      await link.tick();
      assert.equal(readWhere(root, 'sister').houchao, undefined, '走到灯塔家门口算回家');
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

await t('身体：岛上室内室外；两人同一处才算在一块', () => {
  const out = envOf({ room: 'living', houchao: { place: '海滩', placeId: 'beach', indoor: false } }, { tempC: 12, feelsC: 10, rain: true });
  const inn = envOf({ room: 'living', houchao: { place: '茶馆', placeId: 'teahouse', indoor: true } }, { tempC: 12, feelsC: 10, rain: true });

  assert.equal(out.outdoors, true); assert.equal(out.rain, true); assert.equal(inn.outdoors, false); assert.equal(inn.rain, false);
  assert.equal(togetherOf({ houchao: { place: '海滩' } }, { houchao: { place: '海滩' } }, null), 1);
  assert.equal(togetherOf({ houchao: { place: '海滩' } }, { houchao: { place: '茶馆' } }, null), 0);
  assert.equal(togetherOf({ room: 'living', houchao: { place: '海滩' } }, { room: 'living' }, null), 0, '一个在岛上一个在家不算在一块');
});

await t('一条事实怎么说', () => {
  assert.equal(factText({ type: 'mentioned', data: { from: '姐姐' } }), '在候潮被姐姐 @ 了');
  assert.equal(factText({ type: 'unknown_new_type', data: {} }), '', '不认识的新类型跳过');
});

console.log(`\n全部通过 ${n} 组`);
