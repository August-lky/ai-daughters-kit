// 2026-11-13 老大：「生活状态结算也太快了不真实」——妹妹 8 秒里下楼喝水再回灯室（3D 根本没看见她下去），姐姐泡 25 分钟澡 3 秒后就回屋了。
// 现在走路要时间、手上的事要做完，排着的到点接着来。照那两回真事重放一遍。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { goTo, sitDown, settleWhere, readWhere, reportWhere, lookAround, placeText } from '../src/home.js';
import { bath } from '../src/bathroom.js';
import { drink } from '../src/kitchen.js';
import { walkSeconds } from '../src/home-space.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'home-pace-'));
const at = (root, who, t) => settleWhere(root, who, t);

{ // 妹妹：灯室 → 下楼喝口热水 → 回灯室躺椅
  const root = tmp(), t0 = Date.now();

  try {
    goTo(root, 'fish', 'lamp', { why: '守灯', now: t0 - 3600e3 });
    sitDown(root, 'fish', '灯室的躺椅', { now: t0 - 3500e3 });
    const down = walkSeconds('lamp', at(root, 'fish', t0), 'kitchen');

    assert.ok(down >= 60 && down <= 240, `灯室下到厨房 ${down} 秒`);
    const r1 = goTo(root, 'fish', 'kitchen', { why: '下去喝口热水', now: t0 });

    assert.match(r1.walk, /台阶/); assert.ok(!r1.queued); // 2026-11-28 上灯室改成旋转楼梯，不再爬梯子
    drink(root, 'fish', { name: '热水' }, { now: t0 + 3e3 });
    const r3 = goTo(root, 'fish', 'lamp', { why: '回灯室', now: t0 + 5e3 });

    assert.equal(r3.queued, true, '喝水还没喝上就说回去：排着');
    const r4 = sitDown(root, 'fish', '灯室的躺椅', { now: t0 + 8e3 });

    assert.equal(r4.queued, true); assert.match(r4.line, /到时候坐到灯室的躺椅/);
    let w = at(root, 'fish', t0 + 30e3);

    assert.equal(w.room, 'kitchen'); assert.match(placeText(w), /去厨房的路上/, '半路上：在去厨房的路上');
    assert.match(lookAround(root, 'fish', t0 + 30e3), /你正在去厨房的路上/);
    w = at(root, 'fish', t0 + down * 1000 + 20e3);
    assert.equal(w.room, 'kitchen'); assert.equal(w.busy?.what, '喝水', '走到了，在喝水');
    w = at(root, 'fish', t0 + down * 1000 + 70e3);
    assert.equal(w.room, 'lamp'); assert.match(w.busy?.what || '', /路上/, '喝完往回走');
    w = at(root, 'fish', t0 + down * 2000 + 120e3);
    assert.equal(w.room, 'lamp'); assert.equal(w.spot, '灯室的躺椅'); assert.equal(w.busy, undefined); assert.equal(w.queue, undefined, '都做完了');
    assert.ok(t0 + down * 2000 + 60e3 - t0 > 3 * 60e3, '这一趟前后三分钟以上，不再是 8 秒');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }

  ok('妹妹下楼喝水：走路要时间，没喝上就排着，喝完再回灯室坐下；半路上写着在去厨房的路上');
}

{ // 姐姐：泡 25 分钟澡，3 秒后说回屋
  const root = tmp(), t0 = Date.now();

  try {
    goTo(root, 'sister', 'sisterRoom', { why: '待着', now: t0 - 3600e3 });
    const b = bath(root, 'sister', { how: 'soak', hair: true, minutes: 25 }, { now: t0 });

    assert.equal(b.ok, true); assert.match(b.text, /得 25 分钟/);
    const r = goTo(root, 'sister', 'sisterRoom', { why: '回屋', now: t0 + 3e3 });

    assert.equal(r.queued, true); assert.match(r.walk, /还在泡澡.*先不泡了/, '告诉她还在泡、想撂下怎么说');
    assert.equal(at(root, 'sister', t0 + 10 * 60e3).room, 'bath', '十分钟后还泡着');
    reportWhere(root, 'sister', 'idle', t0 + 11 * 60e3);
    assert.ok(readWhere(root, 'sister').queue?.length, '定时报位置不把排着的冲掉');
    assert.equal(at(root, 'sister', t0 + 40 * 60e3).room, 'sisterRoom', '泡完了才回屋');
    const sign = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', fs.readdirSync(path.join(root, '共享', '家')).find((f) => /洗漱|bathroom/i.test(f) && f.endsWith('.json'))), 'utf8')).busy?.bath;

    assert.ok(!sign || sign.until >= t0 + 25 * 60e3, '门口的牌子从走到了开始算');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }

  ok('姐姐泡澡：泡完以前回屋排在后头，牌子按走到了才开始算；定时报位置不冲掉');
}

{ // 撂下、半路改道、被抱走、老爹不算
  const root = tmp(), t0 = Date.now();

  try {
    goTo(root, 'sister', 'sisterRoom', { why: '待着', now: t0 - 3600e3 });
    bath(root, 'sister', { how: 'shower', minutes: 10 }, { now: t0 });
    const r = goTo(root, 'sister', 'living', { why: '先不洗了，下楼看看', now: t0 + 60e3 });

    assert.ok(!r.queued); assert.equal(r.cut, '冲澡'); assert.equal(readWhere(root, 'sister').room, 'living', '说了先不洗了：马上走');
    goTo(root, 'fish', 'lamp', { why: '守灯', now: t0 - 3600e3 });
    goTo(root, 'fish', 'kitchen', { why: '下楼', now: t0 });
    const turn = goTo(root, 'fish', 'reading', { why: '改去读书层', now: t0 + 5e3 });

    assert.ok(!turn.queued, '光是在路上又改主意：直接改道'); assert.equal(at(root, 'fish', t0 + 6e3).room, 'reading');
    goTo(root, 'owner', 'kitchen', { why: '回家', now: t0 });
    assert.equal(readWhere(root, 'owner').busy, undefined, '老爹不算');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }

  ok('说「先不洗了」马上走；光走在路上改主意就改道；老爹不算');
}

console.log(`\n全部通过：${passed} 组`);
