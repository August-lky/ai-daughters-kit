// 3D 家：电梯会动（2026-12-19 老大「要做动画」）。零件和调度都在 lift.js（纯数据 / 纯逻辑），这里只把会动的那几样做成小网格、每帧摆位置：
// 轿厢整个上下挪；每站的对开门（井道那面、塔身那面、屋里圆墙那面）按轿厢停在哪层、门开了几成往两边滑。
// 她走到电梯门口：轿厢过来、门开、她进去、门关、轿厢带着她上下、到了开门她出来、走开几步门关上（people.js 走路前问 gate）。
// 屋里那扇门在 rooms3d.js 盖每层时跳过（skipPart），盖完挂到那层上（attachFloor），跟着那层显隐、裁剪。
// 每帧只改 position，不新建对象。
import * as THREE from 'three';
import { liftParts, createLiftCtl, liftFrame } from './lift.js';
import { buildScenery, partGeometry } from './build.js';
import { LAYOUT } from './logic.js';

const ease = (x) => x * x * (3 - 2 * x);
/** rooms3d.js 合并每层网格时跳过屋里的电梯门（f 不用：每层都一样认）。 */
const skipPart = (f, p) => p.tag === 'liftDoor' && p.move === 'door';

/** 一扇门：小网格 + 往哪边滑、滑多远、属于哪站。 */
function leafOf(p, obj) {
  const yaw = p.rot?.[1] ?? 0;

  return { obj, stop: p.stop, ax: Math.cos(yaw) * p.side * (p.w + 0.01) * 0.96, az: -Math.sin(yaw) * p.side * (p.w + 0.01) * 0.96, last: -1 };
}

export function createLift(scene, { layout = LAYOUT } = {}) {
  const group = new THREE.Group();
  group.name = 'lift';
  scene.add(group);
  const ctl = createLiftCtl(layout), parts = liftParts(layout), baseY = layout.floors[1];
  const leaves = [];

  // 轿厢：实的那些合成一块，两边玻璃半透明
  const carG = buildScenery(parts.filter((p) => p.move === 'car' && !p.glass), { name: 'lift:car' });
  const glassMat = new THREE.MeshLambertMaterial({ color: '#cfe6ee', transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });

  for (const p of parts.filter((q) => q.move === 'car' && q.glass)) { const m = new THREE.Mesh(partGeometry(p), glassMat); m.renderOrder = 3; carG.add(m); }

  group.add(carG);

  // 塔外的门（井道那面、塔身那面）
  for (const p of parts.filter((q) => q.move === 'door')) { const m = buildScenery([p], { name: `lift:door${p.stop}` }); group.add(m); leaves.push(leafOf(p, m)); }

  /** rooms3d.js 盖完一层：屋里那两扇门单独做，挂到这层上。 */
  function attachFloor(f, g, all, planes = null) {
    for (let i = leaves.length - 1; i >= 0; i--) if (leaves[i].floor === f) leaves.splice(i, 1); // 这层重盖过（换拍照参考图那种）：旧的两扇不再管

    for (const p of all) {
      if (!skipPart(f, p)) continue;

      const m = buildScenery([p], { name: `lift:roomDoor${p.stop}` });

      m.traverse((o) => { if (o.material) { o.material.side = THREE.DoubleSide; o.material.clippingPlanes = planes; } });
      g.add(m);
      leaves.push({ ...leafOf(p, m), floor: f });
    }
  }

  function tick(dt) {
    ctl.tick(dt);
    const { car } = ctl, openStop = car.stop >= 0 ? ctl.stops[car.stop] : -1, e = ease(car.open);

    carG.position.y = car.y - baseY;

    for (const L of leaves) {
      const k = L.stop === openStop ? e : 0;

      if (k === L.last) continue;

      L.last = k;
      L.obj.position.set(L.ax * k, 0, L.az * k);
    }
  }

  return { group, skipPart, attachFloor, gate: ctl.gate, tick, ctl, frame: liftFrame() };
}
