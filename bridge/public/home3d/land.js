// 3D 家：礁石小岛和暗礁、对面过桥那头的候潮岛（houchao.js；夜里镇上亮的一串灯、晒鱼鲞）、远处嵊泗的岛、小码头、去候潮城的桥、路牌。
// 2026-11-21 老大：家里的候潮岛换成现在这座（原来对面是花鸟岛和渔村）。
// 镇上那串灯只在海上的事里「对面岛上民宿亮起一串小灯」之后才亮（亮到夜里 11 点），平时不点。
import * as THREE from 'three';
import { islandParts, farIslandParts, roadParts, villageHouses, ROAD, signHeading, HUANIAO } from './scene-parts.js';
import { buildScenery } from './build.js';
import { terrainMesh } from './terrain.js';
import { createHouchao, HOUCHAO } from './houchao.js';

export function createLand(scene) {
  const group = new THREE.Group();
  group.name = 'land';
  scene.add(group);

  // 2026-11-10 老大：真实季节。树叶、草、花分出来，跟着节气变色、谢掉
  const allParts = [...islandParts(), ...roadParts()].filter((p) => !(['grass', 'flower'].includes(p.tag) && Math.abs(p.at[0] - 47.5) < 1.6 && Math.abs(p.at[2] + 1) < 1.4)), isLeaf = (p) => p.tag === 'broadTree' && p.s === 'sphere', isFlower = (p) => p.tag === 'flower', isGrass = (p) => ['grass', 'shrub', 'duneGrass'].includes(p.tag);
  const islet = buildScenery(allParts.filter((p) => !isLeaf(p) && !isFlower(p) && !isGrass(p)), { name: 'land:near', shadow: true });
  const seasonal = { leaves: buildScenery(allParts.filter(isLeaf), { name: 'land:leaves', shadow: true }), grass: buildScenery(allParts.filter(isGrass), { name: 'land:grass', shadow: true }), flowers: buildScenery(allParts.filter(isFlower), { name: 'land:flowers', shadow: true }) };
  for (const g of Object.values(seasonal)) { islet.add(g); g.traverse((m) => { if (m.isMesh) m.material = m.material.clone(); }); }
  // 地面：一整块高度场（terrain.js），顶点色 + 平面着色
  const mesh = terrainMesh(), terrainGeo = new THREE.BufferGeometry(), linear = new Float32Array(mesh.color.length), tmp = new THREE.Color();

  for (let i = 0; i < linear.length; i += 3) { tmp.setRGB(mesh.color[i], mesh.color[i + 1], mesh.color[i + 2], THREE.SRGBColorSpace); linear[i] = tmp.r; linear[i + 1] = tmp.g; linear[i + 2] = tmp.b; }

  terrainGeo.setAttribute('position', new THREE.BufferAttribute(mesh.pos, 3));
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(linear, 3));
  terrainGeo.computeVertexNormals();
  const ground = new THREE.Mesh(terrainGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  ground.name = 'land:terrain'; ground.receiveShadow = true;
  islet.add(ground);
  group.add(islet);
  const far = buildScenery(farIslandParts(), { name: 'land:far' });
  group.add(far);
  // 对面过桥那头的候潮岛：地形、路、房子、码头、集市、山顶公园、树（远景，走不上去）
  const houchao = createHouchao();
  group.add(houchao.group);

  // 地面多高：从天上往下打一条线（只在建场景时打几十次），晒鱼架、灯贴着候潮岛的地面
  houchao.group.updateMatrixWorld(true);
  const groundRay = new THREE.Raycaster();
  const groundY = (x, z, fallback) => {
    groundRay.set(new THREE.Vector3(x, 400, z), new THREE.Vector3(0, -1, 0));
    const hit = groundRay.intersectObject(houchao.group, true)[0];

    return hit ? hit.point.y : fallback;
  };
  const d = new THREE.Object3D(), col = new THREE.Color();

  // 镇上亮灯的地方：公共房子的门脸、集市摊子（位置是烤好的，已经在门口那么高）
  const houses = villageHouses();
  const innPts = [];

  for (const h of houses) innPts.push(h.at[0], h.at[1], h.at[2]);

  const innGeo = new THREE.BufferGeometry();
  innGeo.setAttribute('position', new THREE.Float32BufferAttribute(innPts, 3));
  const inn = new THREE.Points(innGeo, new THREE.PointsMaterial({ color: '#ffd27a', size: 5, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.95 }));
  inn.name = 'land:innLights'; inn.visible = false;
  group.add(inn);

  // 晒鱼鲞：码头东边海滨大路临水那一溜木架子，挂满银白的鱼。只在海上的事里「渔民在晒鱼鲞」那阵子摆出来（守灯时拉近才看得清）
  const rackSpots = HOUCHAO.racks;
  const racks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ flatShading: true }), rackSpots.length * 2);

  for (const [i, [x, gy, z, yaw]] of rackSpots.entries()) {
    const y = groundY(x, z, gy);
    d.rotation.set(0, yaw, 0);
    d.position.set(x, y + 2.6, z); d.scale.set(7, 0.35, 0.35); d.updateMatrix(); racks.setMatrixAt(i * 2, d.matrix); racks.setColorAt(i * 2, col.set('#6f4f33'));
    d.position.set(x, y + 1.55, z); d.scale.set(6.4, 1.9, 0.2); d.updateMatrix(); racks.setMatrixAt(i * 2 + 1, d.matrix); racks.setColorAt(i * 2 + 1, col.set('#d4dbe0'));
  }

  racks.name = 'land:fishRacks'; racks.visible = false;
  group.add(racks);

  // 路牌：「往候潮城」，木牌指着栈道去的方向；字画在小画布上，两面的箭头都指着路去的那头
  const signTex = (text) => {
    const can = document.createElement('canvas');
    can.width = 512; can.height = 160;
    const c = can.getContext('2d');
    c.fillStyle = '#9a7348'; c.fillRect(0, 0, 512, 160);
    c.strokeStyle = '#5a3f26'; c.lineWidth = 10; c.strokeRect(5, 5, 502, 150);
    c.fillStyle = '#fff6e2'; c.font = 'bold 82px "Microsoft YaHei","PingFang SC",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, 256, 84);
    const tex = new THREE.CanvasTexture(can);
    tex.colorSpace = THREE.SRGBColorSpace;

    return tex;
  };

  const wood = new THREE.MeshLambertMaterial({ color: '#9a7348' });
  const board = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.68, 0.08), [wood, wood, wood, wood, new THREE.MeshLambertMaterial({ map: signTex('往候潮城 →') }), new THREE.MeshLambertMaterial({ map: signTex('← 往候潮城') })]);
  const [sx, sy, sz] = ROAD.sign;
  board.position.set(sx, sy + 2.05, sz);
  board.rotation.y = ((90 - signHeading()) * Math.PI) / 180; // 木牌长边朝着路去的方向
  board.name = 'land:sign';
  group.add(board);

  function update(snap, { active, night }) {
    inn.visible = night && active.some((e) => e.model === 'innLights');
    racks.visible = active.some((e) => e.model === 'fishRacks');
  }

  /** 候潮镇上亮灯的那一片大致在哪（守灯时转过去看对面的灯、晒的鱼鲞）。 */
  const villageAt = [0, 1, 2].map((k) => houses.reduce((s, h) => s + h.at[k], 0) / houses.length);

  const SEASON_LOOK = Object.freeze({
    spring: { ground: [0.98, 1.08, 0.94], leaf: [0.95, 1.14, 0.9], grass: [0.98, 1.12, 0.92], bloom: 1 },
    summer: { ground: [0.94, 1.04, 0.88], leaf: [0.86, 1.02, 0.82], grass: [0.92, 1.06, 0.86], bloom: 0.85 },
    autumn: { ground: [1.1, 1, 0.8], leaf: [1.85, 1.06, 0.55], grass: [1.22, 1, 0.68], bloom: 0.5 },
    winter: { ground: [1.08, 0.97, 0.78], leaf: [1.42, 0.98, 0.62], grass: [1.28, 0.96, 0.68], bloom: 0.2 }
  });
  let seasonNow = '';
  /** key：spring / summer / autumn / winter（接口 sky.season.key）。 */
  function setSeason(key) {
    const s = SEASON_LOOK[key];

    if (!s || key === seasonNow) return;

    seasonNow = key;
    ground.material.color.setRGB(...s.ground);
    const tint = (g, rgb) => g.traverse((m) => { if (m.isMesh) m.material.color.setRGB(...rgb); });
    tint(seasonal.leaves, s.leaf);
    tint(seasonal.grass, s.grass);
    seasonal.flowers.traverse((m) => { if (m.isMesh) m.geometry.setDrawRange(0, Math.floor((m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) * s.bloom / 3) * 3); });
  }

  return { group, update, huaniao: HUANIAO, villageAt, setSeason };
}
