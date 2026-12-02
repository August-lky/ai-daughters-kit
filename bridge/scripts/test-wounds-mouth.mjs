// 2026-11-26 老大：嘴里的伤不看身上脏不脏、好得快；欠觉下楼梯磕青别太勤。
import assert from 'node:assert/strict';
import { SYSTEM, addWound } from '../src/physio/wounds.js';

const mk = ({ dirt = 1, mouth = 0.3, debtF = 1 } = {}) => {
  const s = { sig: { debtF, illness: 0 }, skin: { dirt, mouth }, imm: { reserve: 0.6, infect: 0 }, sleep: { S: 0.5 }, mus: { fatigue: 0 }, count: {}, t: 0 };
  SYSTEM.init(s);

  return s;
};

const run = (s, min) => { for (let m = 0; m < min; m += 10) SYSTEM.step(s, { realMs: 0 }, 10); };

let pass = 0;
const t = (name, fn) => { fn(); pass += 1; console.log('✅', name); };

t('身上脏透了：手上的口子会发炎，舌尖烫伤不会', () => {
  const s = mk({ dirt: 1, mouth: 0.3 });
  addWound(s, 'cut', 0.2, { site: '左手食指' });
  addWound(s, 'burn', 0.2, { site: '舌尖' });
  run(s, 2 * 1440);
  const [hand, tongue] = s.wounds.list;
  assert.ok(hand.inf > 0.5, `手上发炎 ${hand.inf}`);
  assert.ok(!tongue || tongue.inf === 0, '舌尖不发炎');
});

t('舌尖好得比手快（约 2.5 倍）', () => {
  const s = mk({ dirt: 0, mouth: 0 });
  addWound(s, 'cut', 0.2, { site: '左手食指' });
  addWound(s, 'burn', 0.2, { site: '舌尖' });
  run(s, 1440);
  const hand = s.wounds.list.find((x) => x.site === '左手食指');
  const tongue = s.wounds.list.find((x) => x.site === '舌尖');
  assert.ok(hand && hand.sev > 0.1, '手一天还没好');
  assert.ok(!tongue || tongue.sev < hand.sev - 0.05, '舌尖好得快');
});

t('很久没刷牙舌尖才慢慢发炎；嘴里清爽了一天左右退掉', () => {
  const s = mk({ dirt: 0, mouth: 1 });
  addWound(s, 'burn', 0.25, { site: '舌尖' });
  run(s, 1440);
  const x = s.wounds.list[0];
  assert.ok(x.inf > 0.1 && x.inf < 0.5, `没刷牙一天：发炎一点 ${x.inf}`);
  x.inf = 1;
  s.skin.mouth = 0;
  run(s, 1440);
  assert.ok(x.inf < 1e-9, '刷了牙一天退掉');
});

t('欠觉下楼梯：一百二十来层才磕一次（11-26 三十来层，11-27 再降）', () => {
  const s = mk({ debtF: 1 });

  for (let i = 0; i < 100; i += 1) SYSTEM.onEvent(s, { type: 'stairs', down: 1 }, { realMs: 0 });

  assert.equal(s.wounds.list.filter((x) => x.kind === 'bruise').length, 0, '100 层不磕');

  for (let i = 0; i < 30; i += 1) SYSTEM.onEvent(s, { type: 'stairs', down: 1 }, { realMs: 0 });

  assert.equal(s.wounds.list.filter((x) => x.kind === 'bruise').length, 1, '130 层磕一次');
});

t('创可贴贴在她说的那处（左手中指）；没说就贴最疼的那处没贴的口子（2026-11-27）', () => {
  const s = mk({ dirt: 0 });

  addWound(s, 'cut', 0.04, { at: 1, site: '左手食指' });
  addWound(s, 'cut', 0.16, { at: 2, site: '左手中指' });
  s.wounds.list[1].inf = 0.6;
  SYSTEM.onEvent(s, { type: 'use', name: '创可贴', note: '左手中指那道切口擦完碘伏包上' }, { realMs: 3 });
  assert.ok(s.wounds.list[1].coverLeft > 0 && !(s.wounds.list[0].coverLeft > 0), '贴在中指');
  const t2 = mk({ dirt: 0 });

  addWound(t2, 'cut', 0.04, { at: 1, site: '左手食指' });
  addWound(t2, 'cut', 0.2, { at: 2, site: '左手中指' });
  SYSTEM.onEvent(t2, { type: 'use', name: '创可贴' }, { realMs: 3 });
  assert.ok(t2.wounds.list[1].coverLeft > 0, '没说贴哪：贴最疼的那处');
});

console.log(`嘴里的伤 / 下楼梯：${pass} 组全过`);
