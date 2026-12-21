// 3D 家：灯塔。塔身一根车出来的锥筒，橘白斜道用着色器画（底下一截蓝）；别的零件照 scene-parts.js 合成一块。
// 灯：守灯的时候亮（接口 outside.watch.lit：日落到日出），「闪·闪——停」，光柱转着，只往海面上照（转到岛和翼房那边就收）。
// 夜里哪扇窗亮：只亮她们（或老爹）此刻在的那间屋，不瞎点灯。
import * as THREE from 'three';
import { LAYOUT, BASE_Y, beamPowerAt, beamSeaFade } from './logic.js';
import { lighthouseParts, lensParts, towerTop } from './scene-parts.js';
import { LIFT } from './plan-design.js';
import { liftFrame, liftSpan } from './lift.js'; // 2026-12-19 直通电梯的玻璃
import { buildScenery, partGeometry } from './build.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function createLighthouse(scene) {
  const group = new THREE.Group();
  group.name = 'lighthouse';
  scene.add(group);

  // 塔身
  const t = LAYOUT.tower, top = towerTop();
  const towerGeo = new THREE.LatheGeometry([new THREE.Vector2(t.r0, BASE_Y), new THREE.Vector2(t.r0 - 0.15, BASE_Y + 3), new THREE.Vector2(t.r1 + 0.2, top - 2), new THREE.Vector2(t.r1, top)], 72);
  const towerMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  towerMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTowerPos;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTowerPos = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vTowerPos;
      vec3 towerColor(){
        float y = vTowerPos.y;
        if (y < ${(BASE_Y + t.blueH).toFixed(2)}) return vec3(0.247, 0.498, 0.690);
        float th = atan(vTowerPos.x, -vTowerPos.z) / 6.28318;
        float ph = (y - ${(BASE_Y + t.blueH).toFixed(2)}) / ${((top - 0.6 - BASE_Y - t.blueH) / 3.5).toFixed(3)} + th;
        float f = fract(ph);
        float e = 0.02;
        float o = smoothstep(0.6 - e, 0.6 + e, f) * (1.0 - smoothstep(1.0 - e, 1.0, f));
        if (y > ${(top - 0.6).toFixed(2)}) o = 0.0;
        return mix(vec3(0.96, 0.95, 0.92), vec3(0.93, 0.42, 0.13), o);
      }`).replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( towerColor(), opacity );');
  };

  const tower = new THREE.Mesh(towerGeo, towerMat);
  tower.name = 'lighthouse:tower'; tower.castShadow = true; tower.receiveShadow = true;
  group.add(tower);

  // 别的零件：窗玻璃先挑出来（夜里按屋子单独亮）
  let parts = null, body = null, chairs = null, lanterns = null, acLed = null, glow = new Map(), recliners = new Map();
  function rebuild(lay = LAYOUT) {
    for (const old of [body, chairs, lanterns, acLed, ...recliners.values()]) if (old) { group.remove(old); old.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); }

    recliners = new Map();

    for (const m of glow.values()) { group.remove(m); m.geometry.dispose(); }

    glow = new Map();
    parts = lighthouseParts(lay);
    const isChair = (p) => p.tag?.startsWith('chair:');
    const isLantern = (p) => p.tag === 'towerLanternGlow';
    const isRecliner = (p) => p.tag?.startsWith('recliner:');
    const isLed = (p) => p.tag === 'airconLed'; // 2026-11-19 灯室迷你空调的指示灯：单独一块，按开没开换颜色
    body = buildScenery(parts.filter((p) => !isChair(p) && !isLantern(p) && !isRecliner(p) && !isLed(p)), { name: 'lighthouse:body', shadow: true });
    acLed = buildScenery(parts.filter(isLed), { name: 'lighthouse:airconLed', shadow: false });

    // 2026-11-12 灯室的躺椅：每把坐直、放倒各一套，按她坐没坐、放没放倒挑一套显示
    for (const tag of new Set(parts.filter(isRecliner).map((p) => p.tag))) {
      const g = buildScenery(parts.filter((p) => p.tag === tag), { name: `lighthouse:${tag}`, shadow: true });
      g.visible = tag.endsWith(':up');
      group.add(g);
      recliners.set(tag, g);
    }
    lanterns = buildScenery(parts.filter(isLantern), { name: 'lighthouse:lanterns', shadow: false }); // 灯室里和屋檐下那四盏，天黑了才亮
    chairs = buildScenery(parts.filter(isChair), { name: 'lighthouse:chairs', shadow: true }); // 外廊两把椅子单独一块：北风大时搬进值班室
    group.add(body, chairs, lanterns, acLed);
    const byRoom = new Map();

    for (const p of parts) if (p.tag?.startsWith('win:')) { const r = p.tag.slice(4);

 if (!byRoom.has(r)) byRoom.set(r, []);

 byRoom.get(r).push(partGeometry({ ...p, sc: p.sc ? p.sc : [1.02, 1.02, 1.3] })); }

    for (const [room, geos] of byRoom) {
      const m = new THREE.Mesh(mergeGeometries(geos.map((g) => { g.deleteAttribute('color');

 return g; })), new THREE.MeshBasicMaterial({ color: '#ffcf7a', polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
      m.name = `lighthouse:glow:${room}`; m.visible = false;
      group.add(m);
      glow.set(room, m);
    }
  }

  rebuild();

  const AC_LED = Object.freeze({ off: '#4a4a4a', cool: '#5fc8ff', heat: '#ff9a3c', fan: '#7be07b', dry: '#7be07b' });

  // 灯室玻璃、灯
  const gy = LAYOUT.floors[4];
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(2.66, 2.66, 2.95, 24, 1, true), new THREE.MeshLambertMaterial({ color: '#f3e8b0', transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }));
  glass.position.set(0, gy + 2.3, 0); glass.name = 'lighthouse:glass'; glass.renderOrder = 2;
  group.add(glass);

  // 2026-12-19 电梯井道的玻璃：淡蓝半透明，看得见里面的轿厢
  const ls = liftSpan(), lf = liftFrame();
  const liftGlass = new THREE.Mesh(new THREE.BoxGeometry(LIFT.w - 0.04, ls.y1 - ls.y0 - 0.1, LIFT.d - 0.04), new THREE.MeshLambertMaterial({ color: '#cfe6ee', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }));
  liftGlass.position.set(lf.c[0], (ls.y0 + ls.y1) / 2, lf.c[1]); liftGlass.rotation.y = lf.yaw; liftGlass.name = 'lighthouse:liftGlass'; liftGlass.renderOrder = 2;
  group.add(liftGlass);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 10), new THREE.MeshBasicMaterial({ color: '#7a6a40' }));
  lamp.position.set(0, gy + 2.15, 0); lamp.name = 'lighthouse:lamp';
  group.add(lamp);

  // 那四盏灯真的照亮灯室和外廊：一直在场景里，白天亮度 0（加减灯会让材质重新编译）
  const lanternLight = new THREE.PointLight('#ffd9a8', 0, 13, 1.2);
  lanternLight.position.set(0, gy + 3, 0); lanternLight.name = 'lighthouse:lanternLight';
  group.add(lanternLight);

  // 透镜组：跟光柱同一根轴、同一个角度转（两面牛眼镜正对两道光柱），中间的镜眼跟灯一起闪；灯不亮的时候停着
  const lensSpin = buildScenery(lensParts(), { name: 'lighthouse:lens', shadow: false });
  lensSpin.position.copy(lamp.position);
  const lensEyeMat = new THREE.MeshBasicMaterial({ color: '#7a6a40' });

  for (const side of [-1, 1]) { const eye = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), lensEyeMat); eye.scale.set(0.4, 1, 1); eye.position.x = side * 0.95; lensSpin.add(eye); }

  group.add(lensSpin);

  // 光柱：一对反向的锥，转着；转到不朝海的那边就收
  const beamGeo = new THREE.ConeGeometry(26, 320, 24, 1, true);
  beamGeo.translate(0, -160, 0); beamGeo.rotateZ(Math.PI / 2); // 尖在灯上，往 +x 张开
  const beamMat = () => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { alpha: { value: 0 } },
    vertexShader: 'varying float vD; varying vec3 vW; varying vec3 vN; void main(){ vD = position.x / 320.0; vW = (modelMatrix * vec4(position,1.0)).xyz; vN = mat3(modelMatrix) * vec3(0.0, position.y, position.z); gl_Position = projectionMatrix * viewMatrix * vec4(vW,1.0); }',
    // 离光轴越远越淡（用视线和锥面的夹角近似：正对着看的那一面最淡），往远处越淡
    fragmentShader: 'uniform float alpha; varying float vD; varying vec3 vW; varying vec3 vN; void main(){ vec3 n = normalize(vN); vec3 v = normalize(cameraPosition - vW); float edge = pow(1.0 - abs(dot(n, v)), 2.0); float a = alpha * (1.0 - smoothstep(0.0, 1.0, vD)) * (0.14 + 0.34 * edge); gl_FragColor = vec4(1.0, 0.92, 0.66, a); }'
  });
  const beams = new THREE.Group();
  beams.name = 'lighthouse:beams';
  beams.position.copy(lamp.position);
  const beamA = new THREE.Mesh(beamGeo, beamMat()), beamB = new THREE.Mesh(beamGeo, beamMat());
  beamB.rotation.y = Math.PI;
  beamA.name = 'lighthouse:beamA'; beamB.name = 'lighthouse:beamB';
  beamA.renderOrder = beamB.renderOrder = 3;
  beams.add(beamA, beamB);
  group.add(beams);

  const state = { lit: false, beamAz: 0, beamPower: 0 };
  /** snap：接口数据；roomsLit：夜里该亮灯的屋子（Set）；night：天黑了没有。 */
  function update(snap, { roomsLit, night, chairsIn = false, recline = {} }) {
    state.lit = Boolean(snap.outside?.watch?.lit);
    chairs.visible = !chairsIn;

    for (const [tag, g] of recliners) { const [, room, who, pose] = tag.split(':');

      g.visible = (recline[`${room}:${who}`] === true) === (pose === 'back'); }
    lanternLight.intensity = night ? 9 : 0;
    const led = AC_LED[snap.aircon?.on ? snap.aircon.run : 'off'] ?? AC_LED.off; // 2026-11-19 迷你空调：关着灰、制冷蓝、制热橙、送风除湿绿
    acLed.traverse((o) => o.material?.color?.set(led));
    lanterns.traverse((o) => o.material?.color?.setScalar(night ? 1 : 0.55));

    for (const [room, m] of glow) m.visible = night && roomsLit.has(room);
  }

  function tick(dt, t, seaUniforms) {
    const power = state.lit ? beamPowerAt(t) : 0; // 灯亮着就一直有光，闪的那两下更亮
    lamp.material.color.setRGB(0.48 + power * 0.52, 0.42 + power * 0.5, 0.25 + power * 0.45);
    lensEyeMat.color.copy(lamp.material.color);
    beams.rotation.y = -(t / 12) * Math.PI * 2; // 12 秒一圈（顺时针，从上往下看）

    if (state.lit) lensSpin.rotation.y = beams.rotation.y; // 透镜和光柱永远对齐；白天灯不亮就停着

    const azA = (((90 - (beams.rotation.y * 180) / Math.PI) % 360) + 360) % 360; // beamA 朝 +x（东）为 90°
    const azB = (azA + 180) % 360;
    const powerA = power * beamSeaFade(azA), powerB = power * beamSeaFade(azB);
    beamA.material.uniforms.alpha.value = powerA;
    beamB.material.uniforms.alpha.value = powerB;

    if (seaUniforms) {
      const a = (azA * Math.PI) / 180;
      seaUniforms.beam.value = powerA;
      seaUniforms.beamDir.value.set(Math.sin(a), 0, -Math.cos(a));
      seaUniforms.beam2.value = powerB;
      seaUniforms.beamDir2.value.set(-Math.sin(a), 0, Math.cos(a)); // 另一道光柱，正好反方向
    }

    state.beamAz = azA; state.beamPower = power;
  }

  /** 剖开看屋里时，灯室玻璃、光柱先收起来（剖口以上的都剪掉了，光柱会悬在半空）。 */
  function setOpen(isOpen) { beams.visible = !isOpen; glass.visible = !isOpen; lamp.visible = !isOpen; lensSpin.visible = !isOpen; }

  return { group, update, tick, rebuild, state, glass, setOpen };
}
