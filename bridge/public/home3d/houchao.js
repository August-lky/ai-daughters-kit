// 3D 家：过桥那头的候潮岛（2026-11-21 老大：「我们3d家的那个候潮的岛可以换成现在这个岛了」）。
// 数据是从候潮那边烤过来的（houchao-data.js），出网格用候潮 3D 页同一份代码（houchao-mesh.js），所以两边看着是同一座岛。
// 远景：地形、路、房子外形和窗、码头、集市、广场、水塘、山顶公园、树；走不上去（散步照旧走到桥头为止）。
import * as THREE from 'three';
import { compile, heightfield, ribbons } from './houchao-mesh.js';
import { TERRAIN, ROADS, TREES, TREE_COLORS, PARTS } from './houchao-data.js';
import { houchaoGround } from './logic.js';



const geometryOf = (m) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(m.color, 3));

  return g;
};

const lit = () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const named = (mesh, name) => { mesh.name = name;

  return mesh; };

/** 地形和路：格点上的高度和颜色都是烤好的；路按地面插值铺，抬高一点免得远看跟地面打架。 */
function groundMeshes() {
  const { x0, z0, cell, nx, nz, palette, h, c } = TERRAIN;
  const idx = (x, z) => Math.round((z - z0) / cell) * (nx + 1) + Math.round((x - x0) / cell);
  const field = heightfield({ x0, z0, cell, nx, nz, height: (x, z) => h[idx(x, z)] / 10, colorAt: (x, _y, z) => palette[c[idx(x, z)]] });

  return [named(new THREE.Mesh(geometryOf(field), lit()), 'land:houchaoTerrain'), named(new THREE.Mesh(geometryOf(ribbons(ROADS, houchaoGround, 0.3, 2)), lit()), 'land:houchaoRoads')];
}

const SLOT_MATERIAL = {
  glow: () => new THREE.MeshBasicMaterial({ vertexColors: true }),
  glass: () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, transparent: true, opacity: 0.6 })
};

/** 房子外形、窗、码头、集市、山顶公园……：玻璃半透明，灯不吃光。 */
function partMeshes() {
  return Object.entries(compile(PARTS)).map(([slot, mesh]) => named(new THREE.Mesh(geometryOf(mesh), (SLOT_MATERIAL[slot] ?? lit)()), `land:houchao:${slot}`));
}

/** 树：树干一批、圆树冠一批、尖树冠一批（实例化，三次画）。 */
function treeMeshes() {
  const pines = TREES.filter((t) => t[3] === 1).length;
  const trunkGeo = new THREE.CylinderGeometry(0.5, 0.6, 1, 5);
  trunkGeo.translate(0, 0.5, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: '#8a6448', flatShading: true }), TREES.length);
  const balls = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshLambertMaterial({ flatShading: true }), Math.max(1, TREES.length - pines));
  const cones = new THREE.InstancedMesh(new THREE.ConeGeometry(0.5, 1, 7), new THREE.MeshLambertMaterial({ flatShading: true }), Math.max(1, pines));
  const d = new THREE.Object3D(), col = new THREE.Color(), n = { balls: 0, cones: 0 };
  const place = (mesh, key, y, size) => { d.position.y = y; d.scale.set(...size); d.updateMatrix(); mesh.setMatrixAt(n[key], d.matrix); mesh.setColorAt(n[key]++, col); };

  for (const [i, [x, gy, z, kind, trunkH, crownW, crownH, ci]] of TREES.entries()) {
    d.position.set(x, gy, z); d.scale.set(0.3, trunkH, 0.3); d.updateMatrix(); trunks.setMatrixAt(i, d.matrix);
    col.set(TREE_COLORS[ci]);

    if (kind === 1) place(cones, 'cones', gy + trunkH * 0.6 + crownH / 2, [crownW, crownH, crownW]);
    else place(balls, 'balls', gy + trunkH + crownH * 0.3, [crownW, crownH, kind === 2 ? crownW * 0.7 : crownW]);
  }

  balls.count = n.balls; cones.count = n.cones;

  return [named(trunks, 'land:houchaoTrunks'), named(balls, 'land:houchaoTrees'), named(cones, 'land:houchaoPines')];
}

/** 候潮岛的远景：一个 Group（地形、路、零件、树）。 */
export function createHouchao() {
  const group = new THREE.Group();
  group.name = 'land:houchao';
  group.add(...groundMeshes(), ...partMeshes(), ...treeMeshes());

  return { group, ground: houchaoGround };
}

export {HOUCHAO} from './houchao-data.js';
