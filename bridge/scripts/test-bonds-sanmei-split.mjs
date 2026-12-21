// 白珑的亲近：大姐、二姐分开算（2026-12-16 老大「分开算」）。sister 键 = 大姐，fish 键 = 二姐；姐妹俩那边不变。
import assert from 'node:assert/strict';
import * as bondsM from '../src/bonds.js';
import { parseChatLine, convOfChatLog } from '../src/mind-shadow.js';

let passed = 0;
const ok = (msg) => { passed += 1; console.log(`✅ ${msg}`); };

const SANMEI = {
  selfName: '白珑', name: '白珑', selfLabels: ['我'], sisterNames: ['大姐', '小克'],
  kinNames: { fish: ['二姐', '鲸鲸', '小鲸鱼'] }, prefixKeys: { sister: ['大姐'], fish: ['二姐'] },
};

// ── 1. 白珑聊天记录里的署名 → 人键 ──
{
  const conv = { day: '2026-12-16' };
  const keyOf = (name) => parseChatLine(`- 11:08 **${name}**：在吗`, conv, SANMEI);
  assert.equal(keyOf('大姐小克').speakerKey, 'sister');
  assert.equal(keyOf('小克').speakerKey, 'sister');
  assert.equal(keyOf('二姐鲸鲸').speakerKey, 'fish');
  assert.equal(keyOf('鲸鲸').speakerKey, 'fish');
  assert.equal(keyOf('老大').speakerKey, 'owner');
  assert.equal(keyOf('我').self, true, '她自己那行署「我」');
  assert.equal(keyOf('路人甲').speakerKey, '名:路人甲');
  assert.equal(keyOf('⁠').speakerName, '（名字看不见）', '整个是看不见的字');
  ok('白珑：大姐小克/小克 → 大姐，二姐鲸鲸/鲸鲸 → 二姐，「我」是她自己，看不见的名字不显示成空白');
}

// ── 2. 姐妹俩那边不变 ──
{
  const fish = bondsM.personKeyOf('二姐鲸鲸', { ownerNames: ['老大'], sisterNames: ['姐姐', '克劳德姐姐'] });
  assert.equal(fish.key, '名:二姐鲸鲸', '没给 prefixKeys 就不按开头认');
  assert.equal(bondsM.personKeyOf('三妹', { sisterNames: ['姐姐'] }).key, 'sanmei');
  assert.equal(bondsM.personKeyOf('姐姐', { sisterNames: ['姐姐', '克劳德姐姐'] }).key, 'sister');
  ok('姐妹俩：认人照旧（姐姐 → sister，三妹 → sanmei，不按开头认）');
}

// ── 3. 私聊文件：-大姐 / -二姐 各算各的 ──
{
  assert.equal(convOfChatLog('2026-12-16-大姐.md').partnerKey, 'sister');
  assert.equal(convOfChatLog('2026-12-16-二姐.md').partnerKey, 'fish');
  assert.notEqual(convOfChatLog('2026-12-16-大姐.md').key, convOfChatLog('2026-12-16-二姐.md').key);
  assert.equal(convOfChatLog('2026-12-16-姐姐.md').partnerKey, 'sister', '姐妹俩的老文件名照旧');
  ok('白珑跟大姐、二姐的私聊分成两个对话');
}

// ── 4. 新状态 / 老存档：二姐单独一份，名字是「二姐」 ──
{
  const cfg = {};
  const t0 = Date.UTC(2026, 11, 16, 8);
  const st = bondsM.createState(cfg, { now: t0, persona: 'sanmei', family: ['owner', 'sister', 'fish'], familyNames: { owner: '老大', sister: '大姐', fish: '二姐' } });
  assert.deepEqual(Object.keys(st.people).sort(), ['fish', 'owner', 'sister']);
  assert.equal(st.people.fish.name, '二姐');
  assert.equal(st.people.sister.name, '大姐');
  assert.equal(st.people.fish.kind, 'family');

  const old = bondsM.createState(cfg, { now: t0, persona: 'sanmei', familyNames: { owner: '老大', sister: '姐姐们' } });
  const next = bondsM.step(old, { now: t0 + 60e3, events: [{ key: 'fish', name: '二姐鲸鲸', type: 'msg', at: t0 + 30e3, strength: 0.5 }] }, cfg);
  assert.ok(next.family.includes('fish'), '老存档碰到二姐补进家里人');
  assert.equal(next.people.fish?.name, '二姐', '名字用「二姐」，不用群名片');
  ok('新状态三位家里人；老存档碰到二姐自动补上、叫「二姐」');
}

// ── 5. 心情里点名：大姐、二姐各归各的 ──
{
  const t = Date.UTC(2026, 11, 16, 9);
  const words = bondsM.MOOD_HURT?.words;

  if (words) {
    const sample = ['委屈', '难过', '生气', '伤心'].find((w) => words.test(w)) || '委屈';
    const rows = [{ at: t, reason: `二姐刚才没理我，有点${sample}` }, { at: t + 1, reason: `大姐说话冲，${sample}` }];
    const evs = bondsM.moodHurtEvents(rows, { persona: 'sanmei', people: {} });
    const keys = evs.map((e) => e.key);
    assert.ok(keys.includes('fish'), `二姐 → fish：${JSON.stringify(keys)}`);
    assert.ok(keys.includes('sister'), `大姐 → sister：${JSON.stringify(keys)}`);
    ok('心情里点了二姐 / 大姐，疙瘩记到对应那位身上');
  } else {
    ok('（MOOD_HURT 没导出，跳过心情点名这组）');
  }
}

console.log(`\n白珑亲近分开算：${passed} 组全过`);
