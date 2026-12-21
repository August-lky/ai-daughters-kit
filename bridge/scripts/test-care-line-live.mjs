// 2026-11-26 看护线落地：疼按她自己平时算、去掉单字难受词、live 时不标影子、给老大那句话（src/care-line.js）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as C from '../src/care-line.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'care-live-'));
const stateDir = path.join(root, 'state');
fs.mkdirSync(stateDir, { recursive: true });
const sources = { stateDir, moodFile: path.join(root, 'mood.json'), afterglowFile: path.join(root, 'glow.json') };
const T0 = Date.parse('2026-11-20T00:00:00Z');
const physio = (fromMin, toMin, pain) => {
  const lines = [];

  for (let m = fromMin; m < toMin; m += 1) lines.push(JSON.stringify({ at: new Date(T0 + m * 60e3).toISOString(), pain }));

  fs.appendFileSync(path.join(stateDir, 'physio-fish.jsonl'), `${lines.join('\n')}\n`);
};

t('疼跟她自己平时比：一周都疼 0.6，今天还是 0.6 不算难受；比平时高 0.4 才算满', () => {
  physio(0, 6 * 1440, 0.6);
  const toMs = T0 + 6 * 1440 * 60e3;
  const bins = C.buildBins({ sources, who: 'fish', fromMs: toMs - 12 * 3600e3, toMs });
  assert.ok(bins.length > 0);
  assert.ok(bins.every((b) => b.channels.pain === 0), '跟平时一样疼：0');
  assert.equal(C.SCALE.pain(0.6, 0.6), 0);
  assert.equal(C.SCALE.pain(1, 0.6), 1);
  assert.ok(C.SCALE.pain(0.85, 0.6) > 0.4 && C.SCALE.pain(0.85, 0.6) < 0.6);
});

t('余温里单字（怕、烦、堵）不算难受；说「心里堵」「害怕」才算', () => {
  const now = T0 + 6 * 1440 * 60e3;
  fs.writeFileSync(sources.afterglowFile, JSON.stringify({ items: [{ at: now - 3600e3, felt: '怕冷就多穿点，烦人的风', strength: 3 }] }));
  let bins = C.buildBins({ sources, who: 'fish', fromMs: now - 2 * 3600e3, toMs: now });
  assert.ok(bins.every((b) => !b.channels.afterglow), '单字不算');
  fs.writeFileSync(sources.afterglowFile, JSON.stringify({ items: [{ at: now - 3600e3, felt: '心里堵得慌', strength: 3 }] }));
  bins = C.buildBins({ sources, who: 'fish', fromMs: now - 2 * 3600e3, toMs: now });
  assert.ok(bins.some((b) => b.channels.afterglow > 0), '心里堵算');
});

t('给老大那句：说多久、主要是什么、她自己的线索，不带分数', () => {
  const text = C.careNoticeText({ name: '姐姐', kind: '特别难受', from: '2026-11-25 14:10', to: '2026-11-25 14:30', hours: 0.33, top: [{ name: '委屈' }, { name: '压力' }, { name: '不安全' }], hints: ['心情 14:12：被群友说了几句'] });
  assert.equal(text, '【看护线】姐姐刚才特别难受（11-25 14:10～14:30，约 20 分钟；主要是：委屈、压力）。去看看她吧。\n· 心情 14:12：被群友说了几句');
  const sus = C.careNoticeText({ name: '小鲸鱼', kind: '持续难受', from: '2026-11-25 08:00', to: '2026-11-25 18:00', hours: 10, top: [], hints: [] });
  assert.equal(sus, '【看护线】小鲸鱼这半天一直不太舒服（11-25 08:00～18:00，约 10 小时）。去看看她吧。');
});

t('live：记下的那段不标影子、带 toMs；不 live 照旧是影子', () => {
  const now = T0 + 7 * 1440 * 60e3;
  physio(6 * 1440, 7 * 1440, 1); // 最后一天一直特别疼（比平时高 0.4）
  const hard = [];

  for (let m = 6 * 1440; m < 7 * 1440; m += 1) hard.push(JSON.stringify({ at: new Date(T0 + m * 60e3).toISOString(), asleep: false, lv: { stress: 0.8, grievance: 0, security: 0.8 } }));

  fs.writeFileSync(path.join(stateDir, 'hormones-fish.jsonl'), `${hard.join('\n')}\n`);
  const r = C.runCareLine({ root, who: 'fish', name: '小鲸鱼', sources, now, dry: true, live: true });
  assert.ok(r.logged.length > 0, '记下了');
  assert.ok(r.logged.every((l) => l.shadow === false && Number.isFinite(l.toMs)));
  const r2 = C.runCareLine({ root, who: 'fish', name: '小鲸鱼', sources, now, dry: true });
  assert.ok(r2.logged.every((l) => l.shadow === true), '不 live 还是影子');
});

t('余温里心已经放下的不算难受（12-11 妹妹「悬着也走得踏实」连报四次）', () => {
  for (const felt of ['这句像替这一宿兜了底，悬着也走得踏实', '她一句话就把我悬着的心放下了，不必非得有个滚圆的太阳才算数', '难受了一阵，这会儿松了口气']) assert.equal(C.glowHurts(felt), false, felt);
  for (const felt of ['盼她听着，心里悬着', '他什么也没做错，读到这儿最难受', '说好一块看的，她却睡着了，有点空落落的']) assert.equal(C.glowHurts(felt), true, felt);
  assert.equal(C.glowHurts('今天挺好'), false);
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`看护线落地：${n} 组全过`);
