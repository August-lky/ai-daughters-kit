// 2026-11-27 疙瘩让她自己记的心情决定：理由里点名 + 被这个人弄得不舒服才算；担心、心疼、否定的不算；程序只认粗话和明显的凶。
import assert from 'node:assert/strict';
import { moodHurtEvents, appraiseInteraction, step, createState, closenessOf } from '../src/bonds.js';
import { createMoodFeel } from '../src/hormone-feed.js';
import fs from 'node:fs';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const rows = (...rs) => rs.map((reason, i) => ({ at: 1000 + i, reason }));

t('点名又说被弄得不舒服：算；强的（生气、心寒）更重', () => {
  const ev = moodHurtEvents(rows('老爹一直不理我，有点委屈', '姐姐凶我，心里堵', '老爹说话不算数，挺失望的', '回得好敷衍，老大是不是不想理我'), { persona: 'fish' });
  assert.deepEqual(ev.map((e) => e.key), ['owner', 'sister', 'owner', 'owner']);
  assert.equal(ev[2].strength, 0.8);
  assert.equal(ev[0].strength, 0.5);
  assert.equal(ev[0].type, 'selfHurt');
});

t('担心、心疼、想念、否定、没点名、晾衣服：都不算', () => {
  const ev = moodHurtEvents(rows('担心老爹熬夜', '心疼姐姐守了一夜灯', '有点想老爹了', '不生气了，老爹哄好了', '气消了，姐姐也认了', '有点委屈，说不上为什么', '姐姐把衣服晾着了'), { persona: 'fish' });
  assert.equal(ev.length, 0);
});

t('姐姐那边：妹妹 / 小鲸鱼认成妹妹，外人按名字认', () => {
  const people = { '名:群友105': { name: '群友105', kind: 'other' } };
  const ev = moodHurtEvents(rows('小鲸鱼冲我发火，有点委屈', '群友105 那句话挺刺耳'), { persona: 'sister', people });
  assert.deepEqual(ev.map((e) => e.key), ['sister', '名:群友105']);
});

t('只看 sinceAt 之后的', () => {
  assert.equal(moodHurtEvents(rows('老爹不理我，委屈', '老爹不理我，委屈'), { sinceAt: 1000 }).length, 1);
});

t('strongOnly：「好」「嗯嗯」「不对」「在忙」不算坏；粗话、「闭嘴」「讨厌你」照算', () => {
  for (const s of ['好', '嗯嗯', '不对，怎么腿也不给看', '在忙', '呵呵']) assert.equal(appraiseInteraction(s, { strongOnly: true }).bad, 0, s);
  for (const s of ['闭嘴', '讨厌你', '傻逼']) assert.ok(appraiseInteraction(s, { strongOnly: true }).bad > 0, s);
});

t('selfHurt 进亲近：疙瘩涨、不算来往次数', () => {
  const st = createState(undefined, { now: 0, persona: 'fish', familyNames: {} });
  const a = step(st, { now: 10, events: [{ type: 'interaction', key: 'owner', name: '老爹', at: 5, good: 0.5, bad: 0 }] });
  const b = step(a, { now: 20, events: [{ type: 'selfHurt', key: 'owner', name: '老爹', at: 15, strength: 0.8 }] });
  assert.ok(b.people.owner.hurt > a.people.owner.hurt);
  assert.equal(b.people.owner.count, a.people.owner.count);
  assert.ok(closenessOf(b, 'owner') < closenessOf(a, 'owner'));
});

t('只写「她 / 他」：先看她自己说的跟谁有关（about），再看当时在跟谁说话（with）；都没有不猜', () => {
  const rs = [
    { at: 1, reason: '他又没回我，有点委屈', with: 'owner' },
    { at: 2, reason: '她把我晾在那儿了', with: 'sister' },
    { at: 3, reason: '有点委屈', about: '姐姐' },
    { at: 4, reason: '他那句话挺刺耳' },
    { at: 5, reason: '他又没回我，委屈', with: 'group:1' },
  ];
  assert.deepEqual(moodHurtEvents(rs, { persona: 'fish' }).map((e) => e.key), ['owner', 'sister', 'sister']);
});

t('委屈看她自己记的心情：新记的几笔里说委屈 → 冷落那条路（点名的记到那人头上，没点名的记成 group）；建之前的不翻旧账', () => {
  let t0 = 100;
  const feel = createMoodFeel({ persona: 'fish', now: () => t0 });
  const st = { timeline: [{ at: 50, reason: '老爹不理我，委屈' }, { at: 150, reason: '老爹不理我，委屈' }, { at: 160, reason: '有点委屈，说不上为什么' }, { at: 170, reason: '担心姐姐' }, { at: 180, reason: '老爹不理我', from: '心情插件' }] };
  const ev = feel.tick(st);
  assert.deepEqual(ev.map((e) => [e.type, e.from]), [['cold', 'owner'], ['cold', 'group']]);
  assert.equal(feel.tick(st).length, 0, '同一笔不算两遍');
});

t('接线：心里那几样不再从关键词算冷落、轻的责备；两边定时读心情时顺带算委屈；qq_mood 两边都有 about', () => {
  const lv2 = fs.readFileSync(new URL('../src/hormones-lv2.js', import.meta.url), 'utf8');
  assert.ok(lv2.includes("for (const k of ['praise', 'scold', 'comfort', 'interest', 'coquette']) if (ap[k] > 0 && (k !== 'scold' || ap[k] >= 1))"));
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  assert.ok(bridge.includes('moodFeel.tick(st)') && sister.includes('sisterMoodFeel.tick(raw)'));
  assert.ok(sister.includes("mood.setFromLine(moodSpec, { with: defaultPeer === 'owner' ? 'owner'"));
  for (const f of ['../src/mcp-snowluma-safe.js', '../sister/qq-mcp.mjs']) assert.ok(fs.readFileSync(new URL(f, import.meta.url), 'utf8').includes('moodStore.set({ mood, delta, dims, reason, about })'), f);
});

console.log(`疙瘩看她自己：${n} 组全过`);
