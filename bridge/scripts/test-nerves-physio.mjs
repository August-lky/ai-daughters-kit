// 2026-11-05 神经图接身体核心（影子）的测试：src/nerves-physio.js。
//   ① 新节点和通路挂得上，旧的 46 个节点、旧边一条不少，每条新边都有 why；
//   ② 通路真能传：冷 → 皮肤 → 丘脑 → 体感 / 岛叶；膀胱满 → PAG → 脑桥；舌头 → 孤束核 → 丘脑 → 岛叶；
//   ③ 调质并排：身体核心皮质醇高 → 新算的皮质醇高，旧的 tonicFrom 不受影响；读不到激素返回 null；
//   ④ physioInputs：平常没输入，冷 / 憋尿 / 很饿才打，读不到返回 []。
import assert from 'node:assert/strict';
import { NODES, EDGES, createRegistry, makeContext, createNet, stepNet, snapshotOf, tonicFrom } from '../src/nerves.js';
import { PHYSIO_NODES, PHYSIO_EDGES, attachPhysio, tonicFromPhysio, physioInputs } from '../src/nerves-physio.js';

let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const T0 = Date.parse('2026-11-05T12:00:00Z');

// ①
{
  const reg = attachPhysio(createRegistry());
  assert.equal(NODES.length, 46, '旧图 46 个节点');
  assert.equal(Object.keys(reg.nodes).length, 46 + PHYSIO_NODES.length);
  for (const n of NODES) assert.ok(reg.nodes[n.id], `旧节点 ${n.id} 还在`);
  for (const e of EDGES) assert.ok(reg.edges.some((x) => x.from === e.from && x.to === e.to), `旧边 ${e.from}→${e.to} 还在`);
  for (const e of PHYSIO_EDGES) {
    assert.ok(e.why && e.why.length >= 8, `${e.from}→${e.to} 写了解剖依据`);
    assert.ok(reg.nodes[e.from] && reg.nodes[e.to], `${e.from}→${e.to} 两头都在`);
  }
  for (const id of ['lung', 'kidney', 'bladder', 'skin', 'musculo', 'tongue', 'liver', 'reproductive']) assert.ok(reg.nodes[id], `新器官 ${id} 是节点`);
  assert.equal(createRegistry().nodes.lung, undefined, '不挂时旧注册表不变（每人一份，互不影响）');
  ok(`挂得上：46 → ${Object.keys(reg.nodes).length} 个节点，新边 ${PHYSIO_EDGES.length} 条都有 why，旧的一条不少`);
}

// ②
{
  const fire = (node, s = 0.9) => {
    const ctx = makeContext({ who: 'fish', registry: attachPhysio(createRegistry()) });
    let st = createNet(ctx, { now: T0 });
    st = stepNet(st, { now: T0 + 20e3, inputs: [{ kind: 'pulse', src: 'physio', node, s, at: T0 + 10 }] }, ctx);
    return snapshotOf(st, ctx).nodes;
  };
  const base = (() => { const ctx = makeContext({ who: 'fish', registry: attachPhysio(createRegistry()) }); return snapshotOf(stepNet(createNet(ctx, { now: T0 }), { now: T0 + 20e3 }, ctx), ctx).nodes; })();
  const up = (n, id) => n[id].a > base[id].a + 1e-3;
  const cold = fire('skin');
  assert.ok(up(cold, 'thalamus') && up(cold, 'somatosensory') && up(cold, 'insula'), '冷 → 皮肤 → 丘脑 → 体感皮层 / 岛叶');
  const pee = fire('bladder');
  assert.ok(up(pee, 'pag') && up(pee, 'pons'), '膀胱满 → PAG → 脑桥排尿中枢');
  const taste = fire('tongue');
  assert.ok(up(taste, 'nts') && up(taste, 'thalamus') && up(taste, 'insula'), '舌头 → 孤束核 → 丘脑 → 岛叶（味觉）');
  const gut = fire('gut');
  assert.ok(up(gut, 'nts'), '胃肠 → 迷走 → 孤束核');
  ok('通路真能传：冷热、尿意、味觉、内脏感觉都走到脑子里');
}

// ③
{
  const reg = attachPhysio(createRegistry());
  const old = tonicFrom({ stress: 0.2 }, reg);
  const calm = tonicFromPhysio({ hormones: { cortisol: { v: 0.35 }, dopamine: { v: 0.4 } } }, reg, old);
  const hi = tonicFromPhysio({ hormones: { cortisol: { v: 0.9 }, dopamine: 0.4 } }, reg, old);
  assert.ok(hi.cortisol > calm.cortisol + 0.3, '身体核心皮质醇高 → 新算的皮质醇高');
  assert.deepEqual(tonicFrom({ stress: 0.2 }, reg), old, '旧算法不受影响');
  assert.equal(hi.acetylcholine, old.acetylcholine, '身体核心没有的乙酰胆碱沿用旧值');
  assert.deepEqual(Object.keys(hi).sort(), Object.keys(old).sort(), '两份调质项目一样，能并排比');
  assert.ok(Object.values(hi).every((x) => x >= 0 && x <= 1));
  assert.equal(tonicFromPhysio(null, reg), null); assert.equal(tonicFromPhysio({}, reg), null);
  ok('调质并排：读身体核心激素另算一份，旧的 hormones.js 那份原样留着');
}

// ④
{
  const sys = (over = {}) => ({ systems: { skin: { cold: 0, hot: 0, warmTouch: 0 }, urinary: { urge: 0.2 }, digestion: { hunger: 0.2 }, respiration: { air: 1 }, musculo: { soreness: 0, fatigue: 0.1 }, immune: {}, reproductive: { cramps: 0 }, ...over } });
  assert.deepEqual(physioInputs(sys(), T0), [], '平常没输入');
  const ins = physioInputs(sys({ skin: { cold: 0.7 }, urinary: { urge: 0.9 }, digestion: { hunger: 0.8 } }), T0);
  assert.deepEqual(ins.map((x) => x.node).sort(), ['bladder', 'gut', 'skin']);
  assert.ok(ins.every((x) => x.kind === 'level' && x.src === 'physio' && x.at === T0 && x.s > 0 && x.s <= 1));
  assert.deepEqual(physioInputs(null), []); assert.deepEqual(physioInputs({}), []);
  ok('身体核心的量 → 新节点输入：冷、憋尿、很饿才打，平常安静');
}

// ⑤ 接进神经影子（hormone-feed 注入 physio）：临时目录，不碰真状态
{
  const { createNerveShadow } = await import('../src/nerves.js');
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerves-physio-'));
  let t = T0;
  const pnow = { hormones: { cortisol: { v: 0.8 } }, systems: { skin: { cold: 0.8 }, urinary: { urge: 0.1 }, respiration: { air: 1 } } };
  const sh = createNerveShadow({ who: 'fish', stateDir: dir, clock: () => t, physio: { attach: attachPhysio, read: () => pnow, inputs: physioInputs, tonic: tonicFromPhysio } });
  assert.ok(sh.registry.nodes.skin, '影子的注册表挂上了新节点');
  t += 61e3;
  const line = sh.tick(t);
  assert.deepEqual(line.physioIn, ['skin'], '冷 → 往皮肤打了一下');
  assert.ok(Math.abs(line.modsPhysio.cortisol - line.mods.cortisol) < 0.05 && line.mods.cortisol >= 0.45, '调质用的是身体核心那份（2026-11-23 落地），日志里照旧并排记一份');
  const plain = createNerveShadow({ who: 'fish', stateDir: fs.mkdtempSync(path.join(os.tmpdir(), 'nerves-plain-')), clock: () => t });
  assert.equal(plain.registry.nodes.skin, undefined, '不注入就是原来的图');
  assert.equal(plain.tick(t + 61e3).modsPhysio, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
  ok('接进神经影子：每分钟读身体核心打输入，日志里并排写 modsPhysio；不注入就是原来的图');
}

// 2026-11-05 舌头接神经图：tongue.js 尝到的结果（尝过-<谁>.jsonl）每分钟取走，变成 taste 事件，舌头 → 孤束核 → 丘脑 → 岛叶
{
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { eventInputs } = await import('../src/nerves.js');
  const { createHormoneFeed } = await import('../src/hormone-feed.js');
  const ctxP = makeContext({ who: 'fish', registry: attachPhysio(createRegistry()) });
  const ins = eventInputs({ type: 'taste', intensity: 0.8 }, ctxP, { at: T0 });
  assert.deepEqual(ins.map((x) => x.node), ['tongue']);
  assert.ok(ins[0].s > 0.8 && ins[0].s <= 1, '浓淡 0.8 → 强度 0.87 左右');
  assert.deepEqual(eventInputs({ type: 'taste', intensity: 0.8 }, makeContext({ who: 'fish' }), { at: T0 }), [], '没挂舌头节点就不打');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-feed-'));
  const stateDir = path.join(root, 'state');
  const tf = path.join(root, '共享', '味道', '尝过-fish.jsonl');
  fs.mkdirSync(path.dirname(tf), { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(tf, `${JSON.stringify({ kind: 'eat', what: '旧的', intensity: 0.9 })}\n`);
  let t = T0;
  const errs = [];
  const feed = createHormoneFeed({ who: 'fish', stateDir, clock: () => t, onError: (e) => errs.push(e) });
  feed.tick();
  const a0 = feed.nerves.snapshot().nodes.tongue.a;
  assert.ok(a0 < 0.1, '开头已有的旧记录不补');
  fs.appendFileSync(tf, `${JSON.stringify({ kind: 'cook-taste', what: '汤', intensity: 0.9 })}\n`);
  t += 1000;
  feed.tick();
  const snap = feed.nerves.snapshot().nodes;
  assert.ok(snap.tongue.a > 0.3, '新尝的一口：舌头亮了');
  assert.deepEqual(errs, []);
  fs.rmSync(root, { recursive: true, force: true });
  // 2026-11-05 姐姐那边：stateDir 是 <根>/sister/state，尝过的记录在 <根>/共享/味道/（原来找成 sister/共享/，姐姐的舌头进不了神经图）
  {
    const sroot = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-feed-sister-'));
    const sdir = path.join(sroot, 'sister', 'state');
    const sf = path.join(sroot, '共享', '味道', '尝过-sister.jsonl');
    fs.mkdirSync(path.dirname(sf), { recursive: true });
    fs.mkdirSync(sdir, { recursive: true });
    fs.writeFileSync(sf, '');
    let ts = T0;
    const sfeed = createHormoneFeed({ who: 'sister', stateDir: sdir, clock: () => ts });
    sfeed.tick();
    fs.appendFileSync(sf, `${JSON.stringify({ kind: 'tea', what: '红茶', intensity: 0.8 })}
`);
    ts += 1000;
    sfeed.tick();
    assert.ok(sfeed.nerves.snapshot().nodes.tongue.a > 0.3, '姐姐喝了口茶：她的舌头也亮了');
    fs.rmSync(sroot, { recursive: true, force: true });
  }
  ok('舌头尝到的东西接成神经图传入：舌头 → 孤束核（→ 丘脑 → 岛叶），旧记录不补，没挂节点不打；姐姐那边也通');
}

console.log(`\n${passed} 组全部通过`);
