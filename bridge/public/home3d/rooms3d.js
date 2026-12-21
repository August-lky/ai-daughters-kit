// 3D 家第 2 步：剖开看屋里。选一层，就把房子在这层地面往上 2.4 米处「揭顶」——
// 只揭房子那一块（一个裁剪盒：塔、翼房、厨房、老爹的屋），海、岛、码头照旧；这一层的墙、家具露出来。点一间屋看它的固定陈设和现在放着的东西。
// 家具零件在 interior.js（纯数据），这里只管变成网格、揭顶、点屋子。
import * as THREE from 'three';
import { kitchenX, wingZ } from './logic.js';
import { floorParts, storedChairs, watchRecliners, ROOMS, roomAt, cutHeight, FLOOR_Y, furnitureOf, goodsParts } from './interior.js';
import { buildScenery } from './build.js';
import { partsBounds } from './chibi.js';
import { housePoint, DESIGN } from './plan.js';


// 裁剪盒（房子那一块）：x -5.5～12，z -9.5～5.2；y 在剖开高度以上的才剪掉（clipIntersection：几个面同时满足才剪）
// 2026-11-08 房子放大了，裁剪盒跟着大；外壳剪到这层地面（看屋里不再被外墙挡），屋里靠图纸把靠镜头的墙做矮
const BOX = Object.freeze({ x0: -8.6, x1: kitchenX(15.8), z0: wingZ(-13), z1: 11.2 });

/** life：life3d.js 的 createLife()（2026-11-28 生活的动静）：合并网格时跳过会动的零件，盖完每层把会动的那几样挂上去。 */
export function createRooms(scene, { life = null } = {}) {
  const group = new THREE.Group();
  group.name = 'rooms';
  scene.add(group);
  const planes = [
    new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6), // y > cut
    new THREE.Plane(new THREE.Vector3(1, 0, 0), -BOX.x1), // x < x1
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), BOX.x0), // x > x0
    new THREE.Plane(new THREE.Vector3(0, 0, 1), -BOX.z1), // z < z1
    new THREE.Plane(new THREE.Vector3(0, 0, -1), BOX.z0) // z > z0
  ];
  // 屋里自己的裁剪面：只剪穿层的柱子、楼梯、梯子
  const insidePlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
  const floors = new Map();
  const goods = new Map(); // 楼层 → 东西那一块
  let goodsData = null, goodsSig = '', chessData = null;
  const light = new THREE.PointLight('#ffd9a8', 0, 34, 1.2); // 屋里的暖光：一直在场景里，不用时亮度 0（加减灯会让材质重新编译）
  light.name = 'rooms:light';
  scene.add(light);
  const state = { open: null };
  let stored = null, chairsIn = false, recline = {};
  const recliners = new Map(); // 2026-11-12 值班室的躺椅：tag → 那一套（坐直 / 放倒）
  // 12-16 白珑东窗靠南挂的切面玻璃珠：早上太阳从东窗照进来，彩虹落在北墙（整面高墙，北窗东边那段）和西边的地板上。
  // 西墙平时只有 1.25 米高（剖开看屋里时矮着），高处不放，免得悬在半空。设计坐标 → 真实坐标走 housePoint。
  // 每片是七道细色条：北墙上竖着贴墙朝南（+z），地板上平躺。
  let rainbow = null, rainbowOn = false;
  function rainbowSpots() {
    const g = new THREE.Group();
    g.name = 'rooms:rainbow:sanmei';
    const COLORS = ['#ff6b6b', '#ffa94d', '#ffe066', '#8ce99a', '#74c0fc', '#748ffc', '#b197fc'];
    const mats = COLORS.map((c) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
    const strip = new THREE.PlaneGeometry(0.026, 0.13);
    const R = DESIGN.SANMEI_ROOM, y0 = FLOOR_Y[2];
    // [哪儿, 设计 x, 设计 z, 离地高, 大小]
    const spots = [['wall', 7.85, R.z0 + 0.07, 1.55, 1], ['wall', 8.2, R.z0 + 0.07, 2.05, 0.8], ['wall', 8.0, R.z0 + 0.07, 1.15, 0.9],
      ['floor', 5.9, -9.2, 0.006, 1.2], ['floor', 6.4, -8.75, 0.006, 1], ['floor', 5.7, -8.4, 0.006, 0.8]];

    for (const [where, xd, zd, h, s] of spots) {
      const [x, z] = housePoint(xd, zd, 2);

      COLORS.forEach((_, k) => {
        const m = new THREE.Mesh(strip, mats[k]);
        const d = (k - 3) * 0.026 * s;

        m.scale.set(s, s, s);

        if (where === 'wall') m.position.set(x + d, y0 + h + (k % 2) * 0.004, z);
        else { m.position.set(x + d, y0 + h, z); m.rotation.x = -Math.PI / 2; }

        g.add(m);
      });
    }

    return g;
  }
  /** 小彩虹亮不亮（main.js 按太阳在不在东边、晴不晴算）。 */
  function setRainbow(on) { rainbowOn = Boolean(on);

    if (rainbow) rainbow.visible = rainbowOn; }

  /** 外廊的椅子搬进值班室了没有。 */
  function setChairsIn(on) { chairsIn = Boolean(on);

 if (stored) stored.visible = chairsIn; }

  /** 躺椅放没放倒：{ 'watchRoom:sister': true, ... }（main.js 按她们的「在哪」算）。 */
  function setRecline(map = {}) { recline = map;

    for (const [tag, g] of recliners) { const [, room, who, pose] = tag.split(':');

      g.visible = (recline[`${room}:${who}`] === true) === (pose === 'back'); } }

  /** 把这些东西的材质都挂上同一组裁剪面（外墙、礁石、屋里的东西）。 */
  function clip(root) {
    root.traverse((o) => {
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];

      for (const m of ms) { m.clippingPlanes = planes; m.clipIntersection = true; m.clipShadows = true; }
    });
  }

  function build(f) {
    if (floors.has(f)) return floors.get(f);

    const all = floorParts(f);
    const g = buildScenery(life ? all.filter((p) => !life.skipPart(f, p)) : all, { name: `rooms:floor${f}`, shadow: false });
    g.traverse((o) => { if (o.material) { o.material.side = THREE.DoubleSide; o.material.clippingPlanes = [insidePlane]; } }); // 薄墙两面都要看得见
    // 能点的家具：每件一个看不见的盒子（只给射线用，不画），稍微放大一点好点中
    const pickMat = new THREE.MeshBasicMaterial({ visible: false });

    for (const it of furnitureOf(f, partsBounds)) {
      const size = it.max.map((v, k) => Math.max(0.25, v - it.min[k]) + 0.08);
      const m = new THREE.Mesh(new THREE.BoxGeometry(...size), pickMat);
      m.position.set(...it.min.map((v, k) => (v + it.max[k]) / 2));
      m.name = `pick:${it.tag}`;
      m.userData.furniture = it;
      g.add(m);
    }

    if (f === 3) { // 值班室：外廊的椅子搬进来时才摆（海上的事「北风刮起来了」）
      stored = buildScenery(storedChairs(), { name: 'rooms:storedChairs', shadow: false });
      stored.visible = chairsIn;
      g.add(stored);
      const parts = watchRecliners();

      for (const tag of new Set(parts.map((p) => p.tag))) {
        const m = buildScenery(parts.filter((p) => p.tag === tag), { name: `rooms:${tag}`, shadow: false });
        m.traverse((o) => { if (o.material) { o.material.side = THREE.DoubleSide; o.material.clippingPlanes = [insidePlane]; } });
        g.add(m);
        recliners.set(tag, m);
      }

      setRecline(recline);
    }

    if (f === 2) { rainbow = rainbowSpots(); rainbow.visible = rainbowOn; g.add(rainbow); } // 12-16 白珑东窗的玻璃珠：晴天早上西墙上的小彩虹

    life?.attachFloor(f, g, all, [insidePlane]);
    g.visible = false;
    group.add(g);
    floors.set(f, g);
    placeGoods(f);

    return g;
  }

  /** 东西（洗漱用品）按真实数据摆：数据变了才重摆这一块。 */
  function placeGoods(f) {
    const g = floors.get(f);

    if (!g) return;

    const old = goods.get(f);

    if (old) { g.remove(old); old.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); goods.delete(f); }

    const parts = goodsParts(goodsData, f, chessData);

    if (parts.length === 0) return;

    const m = buildScenery(parts, { name: `rooms:goods${f}`, shadow: false });
    m.traverse((o) => { if (o.material) o.material.clippingPlanes = [insidePlane]; });
    g.add(m);
    goods.set(f, m);
  }

  function setGoods(bathroom, chess = null) {
    const sig = JSON.stringify([chess, bathroom?.places?.map((p) => p.items.map((it) => [it.name, it.owner, it.low, it.empty, it.qty])), Boolean(bathroom?.busy)]);

    if (sig === goodsSig) return;

    goodsSig = sig; goodsData = bathroom; chessData = chess;

    for (const f of floors.keys()) placeGoods(f);
  }

  /** 重新盖一遍（拍照参考图换整面墙时用）。 */
  function rebuild() { for (const g of floors.values()) { group.remove(g); g.traverse((o) => { o.geometry?.dispose(); }); }

 floors.clear(); goods.clear(); recliners.clear(); stored = null; }

  /** 打开某一层（0～3），null = 回到外面。 */
  function open(f) {
    state.open = f == null || !(f in FLOOR_Y) ? null : Number(f);

    for (const [k, g] of floors) g.visible = k === state.open;

    if (state.open == null) { planes[0].constant = 1e6; insidePlane.constant = 1e6; light.intensity = 0;

 return; }

    build(state.open).visible = true;
    planes[0].constant = state.open === 0 ? cutHeight(0) - 0.65 : FLOOR_Y[state.open] + 0.02; // 外壳只留这层地面以下
    insidePlane.constant = cutHeight(state.open);
    light.position.set(3.2, FLOOR_Y[state.open] + 2.8, -3.9);
    light.intensity = 26;
  }

  /** 点了画面：打开了某层时，先看点中哪件能点的家具，没点中再看点在这层的哪间屋。 */
  const ray = new THREE.Raycaster(), hit = new THREE.Vector3();
  function pickFurniture(ndc, camera) {
    if (state.open == null) return null;

    ray.setFromCamera(ndc, camera);
    const pickers = floors.get(state.open)?.children.filter((o) => o.userData.furniture) || [];
    const hits = ray.intersectObjects(pickers, false).filter((h) => h.point.y <= cutHeight(state.open) + 0.05); // 剖口以上剪掉了，点不到

    return hits.length > 0 ? hits[0].object.userData.furniture : null;
  }

  function pick(ndc, camera) {
    if (state.open == null) return '';

    ray.setFromCamera(ndc, camera);
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(FLOOR_Y[state.open] + 0.4));

    if (!ray.ray.intersectPlane(floorPlane, hit)) return '';

    return roomAt(state.open, hit.x, hit.z);
  }

  /** 这层的屋子名牌放哪（3D 点）。 */
  function labels() {
    if (state.open == null) return [];

    return Object.entries(ROOMS).filter(([, r]) => r.floor === state.open).map(([id, r]) => ({ id, at: new THREE.Vector3(r.label[0], FLOOR_Y[state.open] + 1.9, r.label[1]) }));
  }

  /** 镜头去这层：从西南上方斜着往下看，整层（塔、翼房、厨房）都在画面里。 */
  function view(f) {
    const y = FLOOR_Y[f];

    // 看鱼间从东北看（圆窗在西南那面墙上）；别的层从西南上方斜着看，靠镜头这边的墙是矮的
    if (f === 0) return { pos: [1.5, y + 1.7, -0.55], target: [-6, y + 2.4, 2.2] }; // 11-10 老大：看鱼间封好了，点进来就站在屋里，正对着窗
    if (f === 3) return { pos: [-9, y + 12.5, 11.7], target: [0, y + 0.8, 0] };

    return { pos: [-13.7, y + 19, 18.8], target: [4.7, y + 0.3, -4.4] };
  }

  return { group, open, pick, pickFurniture, labels, view, clip, planes, state, light, setChairsIn, setRecline, setGoods, setRainbow, rebuild };
}
