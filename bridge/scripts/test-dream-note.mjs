// 梦的附言（2026-10-30）：素材 → 一句话、只说一次、服务不在不出事。不碰真脑子、不连真服务。
import assert from 'node:assert/strict';
import { dreamNoteText, replayAndDream } from '../src/dream-note.js';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

{
  const d = { sleepId: '2026-10-30', tone: -0.8, elements: [{ word: '第一百句', kind: '话题' }, { word: '小鲸鱼', kind: '人' }, { word: '阵', kind: '话题' }, { word: '老大', kind: '人' }, { word: '急哭', kind: '话题' }, { word: '小鲸鱼', kind: '人' }] };
  const t = dreamNoteText(d);
  assert.match(t, /^【昨晚的梦】/);
  assert.match(t, /小鲸鱼、老大、第一百句、急哭……/, '人在前、去重、太短的不要、最多 4 个');
  assert.match(t, /有点沉/);
  assert.match(t, /想说就说，不想提也行/);
  assert.doesNotMatch(t, /\d/, '不出现数字');
  assert.match(dreamNoteText({ tone: 0.9, elements: [{ word: '摸摸尾巴', kind: '话题' }] }), /暖暖的/);
  assert.equal(dreamNoteText({ elements: [] }), '');
  assert.equal(dreamNoteText(null), '');
  ok('梦的附言：人在前、去重、按情绪说感觉、空的不说');
}

{
  const calls = [];
  const fake = (dream) => async (p, body) => { calls.push([p, body]); return p === '/dreams' ? { ok: true, dreams: dream ? [dream] : [] } : { ok: true }; };
  const d = { sleepId: 'n1', tone: 0.1, elements: [{ word: '读谱', kind: '话题' }] };
  const r = await replayAndDream(fake(d), 'sister', []);
  assert.equal(r.sleepId, 'n1');
  assert.deepEqual(calls[0], ['/sleep-replay', { brain: 'sister', dryRun: true }], '整理只用 dryRun');
  assert.equal(await replayAndDream(fake(d), 'sister', ['n1']), null, '说过的不再说');
  assert.equal(await replayAndDream(async () => null, 'whale', []), null, '服务不在就算了');
  ok('整理 → 取梦：只 dryRun、说过不再说、服务不在不出事');
}

// 见闻整理（2026-10-30）：睡着时整理完顺手把当天的印象整理成 日子/见闻/<日期>.md（真写，单独的接口 /digest-day）
{
  const calls = [];
  const fake = (dream, { digestFails = false } = {}) => async (p, body, opts) => {
    calls.push([p, body, opts?.timeoutMs]);
    if (p === '/digest-day' && digestFails) throw new Error('见闻整理坏了');
    return p === '/dreams' ? { ok: true, dreams: dream ? [dream] : [] } : { ok: true };
  };
  const d = { sleepId: 'n2', tone: 0.1, elements: [{ word: '章鱼', kind: '话题' }] };
  const r = await replayAndDream(fake(d), 'whale', []);
  assert.equal(r.sleepId, 'n2');
  assert.deepEqual(calls.map((c) => c[0]), ['/sleep-replay', '/digest-day', '/dreams'], '先影子整理，再整理见闻，再取梦');
  assert.deepEqual(calls[1].slice(0, 2), ['/digest-day', { brain: 'whale' }], '默认开；日子 / 条数由服务那边定');
  assert.deepEqual(calls[0].slice(0, 2), ['/sleep-replay', { brain: 'whale', dryRun: true }], '睡眠回放仍然只是影子（dryRun）');
  calls.length = 0;
  await replayAndDream(fake(d), 'sister', [], { digest: false });
  assert.deepEqual(calls.map((c) => c[0]), ['/sleep-replay', '/dreams'], 'digest:false 就不整理见闻');
  calls.length = 0;
  const r2 = await replayAndDream(fake(d, { digestFails: true }), 'sister', []);
  assert.equal(r2.sleepId, 'n2', '见闻整理出错不影响做梦');
  const r3 = await replayAndDream(async () => null, 'whale', []);
  assert.equal(r3, null, '服务不在就算了');
  ok('睡着时：影子整理 → 见闻整理（默认开，可关，出错不影响梦）→ 取梦');
}

console.log(`全部通过：${passed} 组`);
