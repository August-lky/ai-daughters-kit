// 2026-11-26 老大「其他都接上」：L0 熟悉不再整格跳、L2 强度不再卡满、L2 跟着经历进提示、判定门真提醒。
// 临时目录，不碰真脑子、不连记忆服务。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as L0 from '../src/soul-base.js';
import { bodyMoment } from '../src/soul-feel.js';
import { createExperienceStore } from '../src/experience.js';
import { experienceLine, feelPhrase } from '../src/experience-recall.js';
import { createGateRemind, reminderText, shownFileOf } from '../src/gate-remind.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };

const emptyBin = () => ({ physio: [], nerves: [], lv2: [], old: [], senses: [], touches: [] });
const calmPhysio = { hr: 70, adrenaline: 0.05, noradrenaline: 0.1, dopamine: 0.3, cortisol: 0.5, oxytocin: 0.2, pain: 0.1, debt: 1 };
const calmNerves = { act: {}, modsPhysio: { dopamine: 0.3, acetylcholine: 0.3, norepinephrine: 0.3 } };
const sense = (fresh) => ({ habit: fresh ? 1 : 0.5, familiar: { mult: fresh ? 1 : 0.5 } });

t('L0 熟悉：一格只见一样东西时不再在 0 和 1 之间跳，见得多才挪得多', () => {
  let carry = {};
  const seq = [];

  for (const [i, s] of [[0, [sense(false)]], [1, [sense(false)]], [2, [sense(true)]], [3, [sense(false)]]]) {
    const key = `2026-11-06 10:${String(i * 10).padStart(2, '0')}`;
    const r = L0.computeBin(key, { ...emptyBin(), physio: [calmPhysio], nerves: [calmNerves], senses: s }, carry);
    carry = r.carry;
    seq.push(r.row.familiar);
  }

  assert.equal(seq[0], 1, '头一回照见到的算');
  assert.ok(seq[2] > 0.5 && seq[2] < 1, `见惯了的中间冒出一样新的：往下挪一点，不掉到 0（${seq[2]}）`);
  const many = L0.computeBin('2026-11-06 10:20', { ...emptyBin(), physio: [calmPhysio], nerves: [calmNerves], senses: [sense(true), sense(true), sense(true), sense(true)] }, { familiar: 1, famAt: L0.binMs('2026-11-06 10:10') });
  assert.ok(many.row.familiar < seq[2], '一下见了好几样新的，挪得更多');
  const none = L0.computeBin('2026-11-06 10:40', { ...emptyBin(), physio: [calmPhysio], nerves: [calmNerves] }, carry);
  assert.equal(none.row.familiar, null, '这格没见东西还是 null');
});

t('L2 强度：慢慢逼近 1，大事小事分得开，不再一半卡满', () => {
  const index = new Map();
  const base = (v) => ({ net: 0, safety: 0.7, uncertainty: v, curiosity: 0.3, boundary: 1, familiar: null, learning: 0.4, asleep: false });

  for (let m = -360; m <= 180; m += 10) {
    const key = L0.keyOfReal(L0.binMs('2026-11-06 12:00') + m * 60e3);
    index.set(key, { t: key, ...base(0.1) });
  }

  const at = (k, v) => { const key = L0.keyOfReal(L0.binMs('2026-11-06 12:00') + k * 60e3); index.set(key, { ...index.get(key), uncertainty: v }); };

  at(0, 0.4);
  const small = bodyMoment('2026-11-06 12:00', index);
  at(0, 0.9);
  const big = bodyMoment('2026-11-06 12:00', index);
  assert.ok(small.strength < big.strength, `${small.strength} < ${big.strength}`);
  assert.ok(big.strength < 1, '不封顶截断');
  assert.ok(big.z > 2, '原始 z 照记');
});

t('L2 进提示：动得够大才说那会儿的感觉；睡着的不说；她写的短原话跟上，聊天里说的不带', () => {
  const strong = { body: { moments: [{ top: 'uncertainty', moved: { uncertainty: 0.4 }, strength: 0.9, lastMin: 70, asleep: false }] }, words: [] };
  assert.equal(feelPhrase(strong), '那会儿心里很没底，过了一个多小时才过去');
  const mild = { body: { moments: [{ top: 'safety', moved: { safety: -0.2 }, strength: 0.75, lastMin: 40, asleep: false }] }, words: [] };
  assert.equal(feelPhrase(mild), '那会儿有点不踏实，好一阵才过去');
  assert.equal(feelPhrase({ body: { moments: [{ top: 'net', moved: { net: 0.3 }, strength: 0.4, lastMin: 0 }] } }), '', '不够强不说');
  assert.equal(feelPhrase({ body: { moments: [{ top: 'net', moved: { net: 0.3 }, strength: 0.95, lastMin: 0, asleep: true }] } }), '', '睡着时的不说');
  const words = { body: null, words: [{ kind: '说', text: '我来洗碗' }, { kind: '余温', text: '有点舍不得她走' }] };
  assert.equal(feelPhrase(words), '你那时记下：「有点舍不得她走」');
  assert.equal(feelPhrase(null), '');
  const line = experienceLine({ summary: '跟姐姐下棋又输了', times: ['2026-11-21 15:00'] }, '私聊里的', '那会儿有点不踏实');
  assert.equal(line, '· 11-21 跟姐姐下棋又输了（私聊里的）——那会儿有点不踏实');
});

// ── 判定门真提醒 ──
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-remind-'));
const brain = path.join(root, '家', '小鲸鱼', '脑子');
const chat = path.join(root, '家', '小鲸鱼', '聊天记录');
fs.mkdirSync(chat, { recursive: true });
const store = createExperienceStore(brain);
const add = (summary, file) => {
  fs.writeFileSync(path.join(chat, file), '- 21:00 **小鲸鱼**：嗯\n');

  return store.add({ type: '事', weight: 50, summary, who: [], refs: [{ file: path.relative(root, path.join(chat, file)).replaceAll('\\', '/'), line: 1 }], times: ['2026-11-20 21:00'] }, 'test');
};

const house = add('在小房子跟姐姐说以后输了不赖账', '2026-11-20-群小房子.md');
const friend = add('群友459私下说她不喜欢被叫外号', '2026-11-21-抖音群友459.md');
const NOW = Date.parse('2026-11-26T12:00:00Z');
const gate = (id, ev, extra = {}) => ({ at: NOW - 86_400e3, id, kind: '新习惯', page: '我自己', quote: '输了就认，不找补。', derived: false, text: '这几件事好像在给你添一条做法：输了就痛快认。', evidence: [{ id: ev.id, summary: ev.summary }], shown: false, ...extra });
fs.writeFileSync(path.join(brain, '经历', '判定门.jsonl'), `${[
  gate('g_old', house, { at: NOW - 60 * 86_400e3 }),
  gate('g_friend', friend, { text: '有人私下跟你说的事，好像让你对叫外号这件事有了新看法。' }),
  gate('g_house', house),
].map((x) => JSON.stringify(x)).join('\n')  }\n`);

t('判定门：群里不递；朋友私下的只在老爹私聊；太久的不递；递过一次不再递', () => {
  const g = createGateRemind(brain, { root });
  assert.equal(g.take({ viewer: {}, family: false, now: NOW }), '', '群里不递');
  const inHouse = g.take({ viewer: { ownerPrivate: false, session: '群小房子' }, family: true, now: NOW });
  assert.match(inHouse, /^【心里冒出来的】这几件事好像在给你添一条做法/, '小房子里：朋友的那条跳过，递小房子那条');
  assert.match(inHouse, /你在「我自己」里写过：「输了就认，不找补。」/);
  assert.doesNotMatch(inHouse, /g_old|外号/);
  assert.equal(g.take({ viewer: { ownerPrivate: false, session: '群小房子' }, family: true, now: NOW }), '', '小房子那条递过了，朋友的不在这里递');
  const owner = g.take({ viewer: { ownerPrivate: true, session: '老大' }, family: true, now: NOW });
  assert.match(owner, /叫外号/, '老爹私聊里朋友那条能递');
  assert.equal(g.take({ viewer: { ownerPrivate: true, session: '老大' }, family: true, now: NOW }), '', '全递过了');
  const shown = JSON.parse(fs.readFileSync(shownFileOf(brain), 'utf8'));
  assert.deepEqual(Object.keys(shown).sort(), ['g_friend', 'g_house']);
  const raw = fs.readFileSync(path.join(brain, '经历', '判定门.jsonl'), 'utf8');
  assert.match(raw, /"shown":false/, '判定门原文件一个字不改');
});

t('判定门：从经历里算出来的那句不说成「你写过」；长数字抹掉', () => {
  const txt = reminderText({ text: '好像跟 1234567890 有关', quote: '姐姐待我好', page: '信念', derived: true });
  assert.match(txt, /这是从你这些日子的经历里算出来的：「姐姐待我好」/);
  assert.doesNotMatch(txt, /写过|1234567890/);
});

console.log(`L0 / L2 / 判定门：${n} 组全过`);
