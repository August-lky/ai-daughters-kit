// 2026-11-26 老大「接着落地」：心智层（亲近、传染、熟练、走神）进提示（src/mind-felt.js）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMindFelt, peerBondLine, wanderThought, bondWords } from '../src/mind-felt.js';
import { soulWantsLine } from '../src/soul-needs.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-felt-'));
const snap = (felt) => fs.writeFileSync(path.join(dir, 'mind-fish.json'), JSON.stringify({ felt }));
const walks = (list) => fs.writeFileSync(path.join(dir, 'mind-fish.state.json'), JSON.stringify({ wander: { walks: list } }));
const now = Date.now();

t('心里：亲近 / 传染 / 熟练变了才说，每个会话各说各的', () => {
  snap({ bonds: '最近跟姐姐处得挺好。', contagion: '群「小房子」好热闹。', practice: '写东西这个我熟。', wander: '' });
  walks([]);
  const f = createMindFelt(dir, 'fish');
  const a = f.take({ key: 'k', sid: '1', now });
  assert.match(a, /^【这阵子】最近跟姐姐处得挺好；群「小房子」好热闹；写东西这个我熟\n\n$/);
  assert.equal(f.take({ key: 'k', sid: '1', now }), '', '没变不重复');
  assert.match(f.take({ key: 'k', sid: '2', now }), /最近跟姐姐/, '新会话重新说');
  snap({ bonds: '被姐姐冲了几句，心里还有点疙瘩。', contagion: '', practice: '写东西这个我熟。' });
  assert.equal(f.take({ key: 'k', sid: '1', now }), '【这阵子】被姐姐冲了几句，心里还有点疙瘩\n\n', '只说变了的');
});

t('走神：私聊来的片段不过滤，标「私聊里的」；同一个想法一个会话只说一次；太旧的不说', () => {
  walks([{ id: 'w1', atMs: now - 10 * 60e3, thought: { pieces: [{ label: '老爹说明天带包子', private: true }, { label: '群里在聊包子', private: false }], link: { label: '都跟「包子」有关' } } }]);
  const th = wanderThought(path.join(dir, 'mind-fish.state.json'), { now });
  assert.match(th.text, /私聊里的「老爹说明天带包子」/);
  assert.match(th.text, /又想到「群里在聊包子」/);
  const f = createMindFelt(dir, 'fish');
  assert.match(f.take({ key: 'group:1', sid: 'g', now }), /私聊里的「老爹说明天带包子」.*想说就说/, '群里也说（标注不过滤）');
  assert.doesNotMatch(f.take({ key: 'group:1', sid: 'g', now }), /包子/, '说过一次不再说');
  walks([{ id: 'w2', atMs: now - 5 * 3600e3, thought: { pieces: [{ label: 'a' }, { label: 'b' }] } }]);
  assert.equal(wanderThought(path.join(dir, 'mind-fish.state.json'), { now }), null, '五小时前的不算刚才');
});

t('读不到、太旧、关着都不说', () => {
  const f = createMindFelt(dir, 'fish');
  assert.equal(f.take({ key: 'k', sid: 'x', now, enabled: false }), '');
  const old = new Date(now - 3600e3);
  fs.utimesSync(path.join(dir, 'mind-fish.json'), old, old);
  assert.equal(f.take({ key: 'k', sid: 'y', now }), '');
  assert.equal(createMindFelt(path.join(dir, 'nope'), 'fish').take({ now }), '');
});

t('亲近：家里人只说疙瘩 / 热乎，外人按熟悉和亲近说；没这个人不说；不带数字', () => {
  const people = {
    owner: { name: '老爹', kind: 'family', fam: 1, close: 0.9, hurt: 0.4, glow: 0.2 },
    sister: { name: '姐姐', kind: 'family', fam: 1, close: 0.99, hurt: 0, glow: 0.9 },
    '名:阿明': { name: '阿明', kind: 'other', fam: 0.9, close: 0.7, hurt: 0, glow: 0 },
    '名:小红': { name: '小红', kind: 'other', fam: 0.1, close: 0.2, hurt: 0, glow: 0 },
    '名:老王': { name: '老王', kind: 'other', fam: 0.8, close: 0.3, hurt: 0.5, glow: 0 },
  };
  fs.writeFileSync(path.join(dir, '亲近.json'), JSON.stringify({ state: { people } }));
  const line = peerBondLine(dir, [{ owner: true }, { sister: true }, { name: '阿明' }, { name: '小红' }, { name: '老王' }, { name: '没见过' }], { max: 9 });
  assert.equal(line, '（跟老爹上回有点不愉快，心里还有点疙瘩；跟姐姐最近处得挺开心；跟阿明挺亲的；跟小红还不怎么熟；跟老王挺熟，就是没走得多近，上回有点不愉快，心里还有点疙瘩）');
  assert.doesNotMatch(line, /\d/);
  assert.equal(bondWords(people.owner).includes('亲'), false, '家里人不说亲不亲');
  assert.equal(peerBondLine(dir, [{ name: '老爹' }], { ownerNames: ['老爹'] }).startsWith('（跟老爹'), true, '叫法认得出是老爹');
  assert.equal(peerBondLine(path.join(dir, 'nope'), [{ owner: true }]), '', '没有亲近.json 不说');
  assert.equal(peerBondLine(dir, [{ name: '阿明' }, { name: '阿明' }], { max: 9 }), '（跟阿明挺亲的）', '同一个人只说一次');
});

t('灵魂 L6：缺什么、想要什么、这几天说过要什么；打比方的「像我要」不算；太旧的不带（2026-11-26）', () => {
  const brain = path.join(dir, 'brain');
  const ex = path.join(brain, '经历');
  fs.mkdirSync(ex, { recursive: true });
  const day = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const row = (kind, id, obj) => JSON.stringify({ at: now, op: 'add', id, v: 1, [kind]: { id, v: 1, ...obj } });
  const NL = String.fromCharCode(10);
  fs.writeFileSync(path.join(ex, '需要.jsonl'), row('need', 'n1', { channel: 'safety', name: '安全' }) + NL);
  fs.writeFileSync(path.join(ex, '欲望.jsonl'), row('desire', 'd1', { thing: '灯亮着我就心安' }) + NL);
  fs.writeFileSync(path.join(ex, '目标.jsonl'), [
    row('goal', 'g1', { text: '我要挑一个抬头能看见海的', lastSaidAt: day(now - 86400e3) }),
    row('goal', 'g2', { text: '说得像我要出门了', lastSaidAt: day(now - 3600e3) }),
    row('goal', 'g3', { text: '我要学游泳', lastSaidAt: day(now - 20 * 86400e3) }),
  ].join(NL) + NL);
  const line = soulWantsLine(brain, { now });
  assert.match(line, /^这阵子底子里有点缺安全；想要的：「灯亮着我就心安」；你这几天说过要：「我要挑一个抬头能看见海的」/);
  assert.doesNotMatch(line, /出门/, '打比方不算');
  assert.doesNotMatch(line, /游泳/, '二十天前的不带');
  snap({ bonds: '', contagion: '', practice: '' });
  const f = createMindFelt(dir, 'fish', { brainDir: brain });
  assert.match(f.take({ key: 'k', sid: 'soul', now }), /缺安全/);
  assert.equal(f.take({ key: 'k', sid: 'soul', now }), '', '没变不重复');
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`心里：${n} 组全过`);
