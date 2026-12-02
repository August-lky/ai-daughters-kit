// 3D 大脑页（public/brain3d/，2026-11-05）的测试：
//   ① 数据层（data.js）：compact 线解码、30 天窗口、每点最强几条线 + 全图封顶、脑区亮度（海马跟着最近经历、杏仁核跟着心情起伏）、统计；
//   ② 脑区映射（regions.js）：每个区都有一片、语言区只在左半球、同一个点永远落在同一个位置、点落在自己那一片、不认识的区不丢点；
//      有皮层网格时（third_party/dafeiyu-3d-brain/cortex/，不进公开仓库）再用真网格查一遍方位：海马在下面、额极在前、枕叶在后；
//   ③ 页面源码约束：不拼 HTML、不引外网、Three.js 只用 public/vendor/three/ 那一份、手机关泛光、分辨率封顶 1.5、后台停画；
//   ④ 公开仓库导出不带皮层网格；
//   ⑤ 控制台路由（临时目录里造的假文件 + 127.0.0.1 随机端口）。
// 不起服务、不碰活的桥接 / 记忆服务，不开浏览器。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeGraph, selectWindow, topLinks, regionActivity, stats, nodeLook, keepNode, hexRgb, densityScale, linkScales, DAY } from '../public/brain3d/data.js';
import { REGION_SITES, REGION_IDS, buildPatches, placeNodes, hemiFor, hash01, cloudRegions, regionRadius } from '../public/brain3d/regions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

// ── ① 数据层 ───────────────────────────────────────────────────────────────
const NOW = Date.UTC(2026, 10, 5, 12);
const node = (id, o = {}) => ({ id, type: 'event', region: 'hippo', at: NOW - DAY, importance: 0.5, ...o });
{
  const g = decodeGraph({
    generatedAt: NOW, linkTypes: ['core', 'recall'], recent: ['c'],
    nodes: [node('a'), node('b', { at: NOW - 60 * DAY }), node('c', { at: NOW - 90 * DAY }), node('d', { at: NOW - 90 * DAY, importance: 0.9 }), node('e', { type: 'identity', at: 0 })],
    links: [[0, 1, 1, 0.9], [0, 3, 0, 0.4], [0, 0, 0, 1], [0, 99, 0, 1], { source: 'a', target: 'e', type: 'core', weight: 0.7 }],
  });
  assert.equal(g.nodes.length, 5);
  assert.deepEqual(g.links.map((l) => [l.s, l.t, l.type]), [[0, 1, 'recall'], [0, 3, 'core'], [0, 4, 'core']], '自环、越界的线丢掉，对象格式的线也认');
  assert.equal(g.now, NOW);
  const w = selectWindow(g);
  assert.deepEqual(w.nodes.map((n) => n.id), ['a', 'c', 'd', 'e'], '30 天外的不要，除非重要、刚想起、身份');
  assert.deepEqual(w.links.map((l) => [w.nodes[l.s].id, w.nodes[l.t].id]), [['a', 'd'], ['a', 'e']], '一头被挑掉的线不留，下标重排');
  assert.equal(selectWindow(g, { all: true }).nodes.length, 5, 'all = 全给');
  assert.ok(keepNode(node('x', { type: 'entity', at: 0 }), NOW), '实体一直在');
  assert.ok(!keepNode(node('x', { at: 0 }), NOW), '没时间又不重要的不先给');
  ok('数据层：compact 线解码、30 天窗口（重要的、刚想起的、身份、实体留着）');
}
{
  // 星形：0 号连 1..10，权重递增；每点留 2 条，全图封顶 5 条
  const links = Array.from({ length: 10 }, (_, i) => ({ s: 0, t: i + 1, w: (i + 1) / 10 }));
  const top = topLinks(links, 11, { perNode: 2, max: 5 });
  assert.equal(top.length, 5);
  assert.deepEqual(top.map((l) => l.t), [10, 9, 8, 7, 6], '按权重从高到低');
  assert.equal(topLinks(links, 11, { perNode: 1, max: 99 }).length, 10, '叶子点各自要它唯一那条');
  assert.deepEqual(topLinks([], 0), []);
  ok('线：每个点权重最高的几条 + 全图封顶');
}
{
  const ids = ['hippo', 'amygdala', 'pfc'];
  const quiet = regionActivity([node('a', { at: NOW - 10 * DAY }), node('p', { region: 'pfc', type: 'reflection', at: NOW - 10 * DAY })], NOW, ids);
  assert.equal(quiet.hippo.level, 0, '十天前的事不让海马亮');
  const busy = regionActivity(Array.from({ length: 30 }, (_, i) => node(`h${i}`, { at: NOW - i * 3600000 })), NOW, ids);
  assert.ok(busy.hippo.level > 0.7 && busy.hippo.level < 1, `最近经历多，海马亮（${busy.hippo.level}）`);
  assert.equal(busy.amygdala.level, 0, '没情绪，杏仁核不亮');
  const calm = regionActivity(Array.from({ length: 8 }, (_, i) => node(`m${i}`, { region: 'amygdala', at: NOW - 3600000, emotion: 'calm', valence: 0.2 })), NOW, ids);
  const stormy = regionActivity(Array.from({ length: 8 }, (_, i) => node(`m${i}`, { region: 'amygdala', at: NOW - 3600000, emotion: i % 2 ? 'happy' : 'sad', valence: i % 2 ? 1 : -1 })), NOW, ids);
  assert.ok(stormy.amygdala.swing > calm.amygdala.swing * 2 && stormy.amygdala.level > 0.8, `心情起伏大，杏仁核亮（平静 ${calm.amygdala.swing}，起伏 ${stormy.amygdala.swing}）`);
  const recalled = regionActivity([node('p', { region: 'pfc', type: 'reflection', at: NOW - 20 * DAY, recentlyRecalled: true })], NOW, ids);
  assert.ok(recalled.pfc.level > 0 && recalled.pfc.recalled === 1, '刚想起的点让那个区亮一点');
  assert.deepEqual(Object.keys(regionActivity([node('x', { region: '没有这个区' })], NOW, ids)), ids, '不认识的区不报错');
  ok('脑区亮度：海马跟最近经历、杏仁核跟心情起伏、想起来亮一下');
}
{
  const s = stats([node('a'), node('b', { type: 'fact', region: 'temporal', emotion: 'happy' }), node('c')], [{}], { types: [{ id: 'event', label: '事件', color: '#e8833a' }] });
  assert.equal(s.nodes, 3); assert.equal(s.links, 1);
  assert.deepEqual(s.types.map((t) => [t.id, t.label, t.count]), [['event', '事件', 2], ['fact', 'fact', 1]], '有中文名用中文名，没有就原样，按数量排');
  assert.deepEqual(s.emotions.map((t) => t.id), ['happy'], '没情绪的不算进情绪');
  const big = nodeLook(node('x', { importance: 1, at: NOW }), NOW), small = nodeLook(node('y', { importance: 0, at: NOW - 30 * DAY }), NOW);
  assert.ok(big.size > small.size && big.alpha > small.alpha, '重要的、新的更大更亮');
  assert.ok(nodeLook({ type: 'entity', degree: 400 }, NOW).size <= 11, '实体再多连线也有上限');
  assert.deepEqual(hexRgb('#ff0000'), [1, 0, 0]); assert.equal(hexRgb('bad').length, 3);
  ok('统计和点的样子');
}
{
  // 11-05 老大看到姐姐小脑那一团叠爆了：点多的区每个点淡、总亮度按平方根长（多的地方仍然更亮）
  assert.equal(densityScale(10), 1, '点少的区不压');
  assert.ok(densityScale(405) < 0.45 && densityScale(405) >= 0.3, `四百个点的区每个点压到四成左右（${densityScale(405).toFixed(2)}）`);
  assert.ok(405 * densityScale(405) > 60 * densityScale(60), '压过以后，多的那片总亮度还是比少的大');
  const ns = [{ region: 'cereb' }, { region: 'cereb' }, { region: 'pfc' }];
  const many = [...Array.from({ length: 48 }, () => ({ s: 0, t: 1 })), { s: 0, t: 2 }];
  const k = linkScales(many, ns);
  assert.equal(k.length, 49); assert.ok(k[0] < 0.6 && k[48] === 1, '同一对脑区之间线多的每条淡，孤零零那条不压');
  ok('挤在一起的地方不叠爆：点按区密度、线按脑区对的条数压亮度');
}

// ── ② 脑区映射 ─────────────────────────────────────────────────────────────
// 假网格：两个半球各是一个椭球面的点（RAS：左半球 x<0），足够查方位和确定性
function fakeHemi(side, n = 6000) {
  const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = hash01(`u${side}${i}`) * 2 - 1, th = hash01(`t${side}${i}`) * Math.PI * 2, r = Math.sqrt(1 - u * u);
    const nx = r * Math.cos(th), ny = r * Math.sin(th), nz = u;
    positions.set([side * 0.75 + nx * 0.72, ny * 1.8, nz * 1.25], i * 3); normals.set([nx, ny, nz], i * 3);
  }
  return { side, positions, normals };
}
{
  const hemis = [fakeHemi(-1), fakeHemi(1)];
  const patched = buildPatches(hemis, { hippo: 400 });
  for (const rid of REGION_IDS) {
    const sides = patched.filter((h) => h.patches[rid]?.length >= 30).map((h) => h.side);
    if (REGION_SITES[rid].side === 'left') assert.deepEqual(sides, [-1], `${rid} 只在左半球`);
    else assert.deepEqual(sides, [-1, 1], `${rid} 两个半球都有一片`);
  }
  assert.ok(regionRadius('hippo', 1000) > regionRadius('hippo', 10), '点多的区片大');
  const nodes = [...REGION_IDS.map((r) => ({ id: `n-${r}`, region: r })), { id: 'odd', region: '新区' }];
  const a = placeNodes(nodes, hemis, patched), b = placeNodes(nodes, hemis, patched);
  assert.deepEqual([...a.xyz], [...b.xyz], '同一个点永远落在同一个位置');
  assert.ok(a.at.every(Boolean), '每个点都有地方落（不认识的区落到身份核心）');
  nodes.slice(0, -1).forEach((n, k) => {
    const { hemi, vertex } = a.at[k];
    assert.ok(patched[hemi].patches[n.region].includes(vertex), `${n.region} 的点落在 ${n.region} 那一片`);
    if (REGION_SITES[n.region].side === 'left') assert.equal(patched[hemi].side, -1, `${n.region} 落在左半球`);
  });
  const z = (rid) => { const k = REGION_IDS.indexOf(rid); return a.xyz[k * 3 + 2]; }, y = (rid) => a.xyz[REGION_IDS.indexOf(rid) * 3 + 1];
  assert.ok(y('pfc') > 0.8 && y('occipital') < -0.8, '额极在前、枕叶在后');
  assert.ok(z('hippo') < 0 && z('dlpfc') > 0, '海马在下、背外侧前额叶在上');
  const picks = new Set(Array.from({ length: 200 }, (_, i) => hemiFor(`x${i}`, 'hippo', patched)));
  assert.deepEqual([...picks].sort(), [0, 1], '两边都有的区，点分到两个半球');
  assert.equal(cloudRegions(Int8Array.from([3, 1, 2, 5, 4]), 2).join(','), '3,2,4', '点云的区按步长抽');
  ok('脑区映射（假网格）：每区一片、语言区在左、位置稳定、点落在自己那片、方位对');
}
{
  const dir = path.join(ROOT, 'third_party', 'dafeiyu-3d-brain', 'cortex');
  if (!fs.existsSync(path.join(dir, 'lh.bin'))) console.log('⏭  真网格不在（公开仓库不带，请自行下载），跳过真网格那一条');
  else {
    const read = (side) => {
      const buf = fs.readFileSync(path.join(dir, `${side}.bin`)), ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const count = new DataView(ab).getUint32(0, true);
      return { side: side === 'lh' ? -1 : 1, positions: new Float32Array(ab, 8, count * 3) };
    };
    const hemis = [read('lh'), read('rh')];
    assert.ok(hemis[0].positions.length / 3 > 140000 && hemis[1].positions.length / 3 > 140000, '网格完整（各十四万多个顶点）');
    const t0 = Date.now(), patched = buildPatches(hemis, { hippo: 488, cereb: 255, pfc: 299 }), ms = Date.now() - t0;
    assert.ok(ms < 4000, `分片要快（${ms} 毫秒）`);
    const centroid = (hi, rid) => { const p = hemis[hi].positions, list = patched[hi].patches[rid], c = [0, 0, 0]; for (const v of list) for (let k = 0; k < 3; k++) c[k] += p[v * 3 + k] / list.length; return c; };
    for (const rid of REGION_IDS) for (const hi of REGION_SITES[rid].side === 'left' ? [0] : [0, 1]) assert.ok(patched[hi].patches[rid].length >= 60, `${rid} 在真网格上有一片`);
    const hip = centroid(0, 'hippo'), pfc = centroid(0, 'pfc'), occ = centroid(0, 'occipital'), dl = centroid(0, 'dlpfc'), tmp = centroid(0, 'temporal'), core = centroid(0, 'core');
    assert.ok(pfc[1] > 1.2 && occ[1] < -1.2, `额极在前（${pfc[1].toFixed(2)}）、枕叶在后（${occ[1].toFixed(2)}）`);
    assert.ok(hip[2] < -0.3 && dl[2] > 0.5, `海马在下（${hip[2].toFixed(2)}）、背外侧前额叶在上（${dl[2].toFixed(2)}）`);
    assert.ok(tmp[0] < core[0] - 0.6, `颞叶外侧比内侧前额叶更靠外（${tmp[0].toFixed(2)} vs ${core[0].toFixed(2)}）`);
    ok(`脑区映射（真网格）：每区都有一片、方位对（分片 ${ms} 毫秒）`);
  }
}

// ── ③ 页面源码约束 ─────────────────────────────────────────────────────────
{
  const dir = path.join(ROOT, 'public', 'brain3d');
  const files = fs.readdirSync(dir).filter((f) => /\.(html|js|css)$/.test(f));
  assert.ok(files.includes('index.html') && files.includes('scene.js') && files.includes('main.js'), '页面、场景、界面三个文件都在');
  const all = files.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);
  for (const [f, src] of all) {
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(/, `${f} 不拼 HTML`);
    assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /https?:\/\/(?!127\.0\.0\.1|localhost)[a-z]/i, `${f} 不引外网`);
  }
  const scene = fs.readFileSync(path.join(dir, 'scene.js'), 'utf8'), main = fs.readFileSync(path.join(dir, 'main.js'), 'utf8'), html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(scene, /Math\.min\([^)]*devicePixelRatio[^)]*1\.5\)/, '分辨率倍率封顶 1.5');
  assert.match(scene, /visibilityState/, '切到后台停画');
  assert.ok(scene.includes('1000 / (this.mobile ? 30 : 200)'), '限帧：电脑 200、手机 30');
  assert.ok(main.includes('await getGraphJson(') && /没有回应/.test(main), '记忆服务还在算时自动再要几次，不直接报错');
  assert.ok(fs.readFileSync(path.join(ROOT, 'src', 'daughters-console.js'), 'utf8').includes('timeoutMs: 90_000'), '控制台转发图谱等够 90 秒');
  assert.ok(!scene.includes('sin(uTime*5.'), '点不快闪');
  assert.match(scene, /mobile/i, '手机另有一套（关泛光）');
  assert.match(main + scene, /\/vendor\/three\//, 'Three.js 用 public/vendor/three/ 那一份');
  assert.doesNotMatch(main + scene + html, /dafeiyu-3d-brain\/three|panel-assets/, '不用参考包自带的那份 Three.js');
  assert.match(html, /brain\.html/, '能切回 2D 大脑页');
  assert.match(html + main, /Anderson Winkler/, '皮层网格的署名在页面上');
  ok('页面源码：不拼 HTML、不引外网、Three.js 一份、手机关泛光、封顶 1.5、后台停画、能回 2D、有署名');
}

// ── ④ 公开仓库不带网格 ─────────────────────────────────────────────────────
{
  const kit = fs.readFileSync(path.join(ROOT, 'scripts', 'publish-kit.mjs'), 'utf8');
  const dirs = /for \(const d of (\[[^\]]+\])\) n\[`bridge\/\$\{d\}`\]/.exec(kit);
  assert.ok(dirs, '导出脚本里找得到复制哪些目录的那一行');
  assert.ok(!JSON.parse(dirs[1].replace(/'/g, '"')).includes('third_party'), '桥接的 third_party/（放网格的地方）不整个导出');
  assert.match(kit, /cortex/, '导出脚本另外明写排除皮层网格（以后有人把网格挪进 public/ 也不会带出去）');
  assert.ok(!fs.existsSync(path.join(ROOT, 'public', 'brain3d', 'cortex')), '网格不放在 public/ 下');
  assert.ok(fs.existsSync(path.join(ROOT, 'third_party', 'dafeiyu-3d-brain', 'LICENSE')) || !fs.existsSync(path.join(ROOT, 'third_party', 'dafeiyu-3d-brain')), '参考包带着许可证');
  ok('公开仓库：皮层网格不导出');
}

// ── ⑤ 控制台路由：页面、Three.js 子目录、皮层网格都要令牌，别的文件名和路径穿越拿不到 ─────────
{
  const { createDaughtersConsole, isDaughtersPath, isDaughtersPage } = await import('../src/daughters-console.js');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'brain3d-'));
  const put = (rel, body) => { const f = path.join(work, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('public/brain3d/index.html', '<!doctype html><title>3D 大脑</title>');
  put('public/brain3d/main.js', 'export {}');
  put('public/vendor/three/three.module.min.js', 'export const REVISION = "170";');
  put('public/vendor/three/addons/postprocessing/Pass.js', 'export class Pass {}');
  put('third_party/dafeiyu-3d-brain/cortex/lh.bin', Buffer.from([1, 2, 3, 4]));
  put('third_party/dafeiyu-3d-brain/cortex/secret.txt', '不该被读到');
  const TOKEN = 'test-token-brain3d';
  const dc = createDaughtersConsole({ data: { beliefs: (who) => ({ ok: true, who, beliefs: [] }) }, live: {}, fish: {}, publicDir: path.join(work, 'public'), isAuthed: (rq, url) => String(url.searchParams.get('token') ?? rq.headers['x-console-token'] ?? '') === TOKEN });
  const server = http.createServer(async (rq, rs) => {
    const url = new URL(rq.url, 'http://127.0.0.1');
    const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };
    if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody: async () => ({}) }))) sendJson({ ok: false }, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (p, tok = true) => { const r = await fetch(base + p, { headers: tok ? { 'x-console-token': TOKEN } : {} }); return { status: r.status, type: r.headers.get('content-type'), buf: Buffer.from(await r.arrayBuffer()) }; };
  try {
    assert.ok(isDaughtersPath('/brain3d/main.js') && isDaughtersPath('/brain3d/cortex/lh.bin') && isDaughtersPage('/brain3d/index.html'), '闸门认得 3D 大脑的路径');
    for (const p of ['/brain3d/index.html', '/brain3d/main.js', '/brain3d/cortex/lh.bin', '/vendor/three/three.module.min.js']) assert.equal((await get(p, false)).status, 403, `${p} 没令牌不给`);
    assert.equal((await get('/api/daughters/beliefs?who=fish', false)).status, 403, '信念没令牌不给');
    assert.equal(JSON.parse((await get('/api/daughters/beliefs?who=sister')).buf.toString()).who, 'sister', '信念按人给');
    assert.equal((await get('/api/daughters/beliefs?who=whale')).status, 400, 'who 只认 fish / sister');
    assert.match((await get('/brain3d/index.html')).buf.toString(), /3D 大脑/);
    assert.equal((await get('/brain3d/')).status, 200, '/brain3d/ 就是 index.html');
    assert.match((await get('/brain3d/main.js')).type, /javascript/, '模块按 JS 给');
    assert.match((await get(`/brain3d/main.js?token=${TOKEN}`, false)).buf.toString(), /export/, '?token= 也行（模块 import 带不了头）');
    assert.equal((await get('/vendor/three/addons/postprocessing/Pass.js')).status, 200, 'Three.js 的 addons 子目录能取');
    const bin = await get('/brain3d/cortex/lh.bin');
    assert.equal(bin.status, 200); assert.equal(bin.type, 'application/octet-stream'); assert.deepEqual([...bin.buf], [1, 2, 3, 4]);
    for (const p of ['/brain3d/cortex/secret.txt', '/brain3d/cortex/..%2F..%2Fsecret.txt', '/brain3d/cortex/rh.bin', '/brain3d/../secret.txt', '/brain3d/sub/x.js', '/vendor/three/../../secret.txt', '/vendor/three/a/b/c/d.js'])
      assert.equal((await get(p)).status, 404, `${p} 拿不到`);
    const miss = JSON.parse((await get('/brain3d/cortex/rh.bin')).buf.toString());
    assert.match(miss.error, /自行下载/, '网格不在时说请自行下载');
  } finally { server.close(); fs.rmSync(work, { recursive: true, force: true }); }
  ok('控制台路由：3D 页、Three.js 子目录、皮层网格要令牌；只认登记的文件名，穿越拿不到，没网格说请自行下载');
}

{
  const D = await import('../public/brain3d/data.js');
  const nodes = [{ id: 'e_a', type: 'experience' }, { id: 'c1', type: 'event' }, { id: 'c2', type: 'event' }, { id: 'e_b', type: 'experience' }, { id: 'x', type: 'event' }];
  const links = [{ s: 0, t: 1, type: 'source' }, { s: 2, t: 0, type: 'source' }, { s: 3, t: 2, type: 'source' }, { s: 4, t: 0, type: 'semantic' }];
  const belief = { evidence: [{ id: 'e_a', side: 'support', summary: 'a' }, { id: 'e_b', side: 'against', summary: 'b' }, { id: 'e_gone', side: 'support', summary: '图上没有' }] };
  const r = D.beliefPoints(belief, nodes, links);
  assert.deepEqual([...r.lit].sort((x, y) => x[0] - y[0]), [[0, 'support'], [1, 'support-link'], [2, 'against-link'], [3, 'against']], '经历本身 + 顺着真连线的出处；又撑又反的算反；语义线不算');
  assert.equal(r.lit.has(4), false, '不是出处的线不亮');
  assert.deepEqual(r.pairs, [[0, 1], [0, 2], [3, 2]], '线就是真连着的那几条');
  assert.deepEqual(r.evidence.map((e) => e.node), [0, 3, -1], '图上没有的如实是 -1');
  assert.equal(r.matched, 2);
  assert.equal(D.beliefPoints(belief, [{ id: 'y', type: 'event' }], []).lit.size, 0, '图上还没有经历点：不猜');
  assert.equal(D.keepNode({ type: 'experience', at: 0 }, Date.now()), true, '经历不受 30 天窗口限制');
  assert.deepEqual(D.strengthRgb(null), [0.3, 0.33, 0.38], '没有强度的给灰');
  assert.ok(D.strengthRgb(1)[2] > D.strengthRgb(0)[2] && D.strengthRgb(0)[0] > D.strengthRgb(1)[0], '牢的偏青，淡的偏红');
  const main = fs.readFileSync(fileURLToPath(new URL('../public/brain3d/main.js', import.meta.url)), 'utf8');
  const data = fs.readFileSync(fileURLToPath(new URL('../public/brain3d/data.js', import.meta.url)), 'utf8');
  assert.ok(!/matchEvidence|bigramSim|quotes/.test(main + data), '按时间、字面猜的那段没了');
  const page = fs.readFileSync(fileURLToPath(new URL('../public/brain3d/index.html', import.meta.url)), 'utf8');
  assert.ok(!page.includes('灵魂系统还没做'), '占位那句没了');
  assert.ok(main.includes('function sharedChip(') && main.includes('n.sharedBoth') && main.includes('landShared()'), '记#21：两边都记着的经历有去对方那边的连线');
  ok('信念亮点：证据就是图上的经历点，顺着真连线带上出处；图上没有不猜；反例不被盖掉');
}

console.log(`\n${passed} 项全过`);
