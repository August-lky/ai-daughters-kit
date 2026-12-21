// 3D 家：海上的事。船、鸟、江豚、补给船都按 src/home.js 每小时抽的那一批事件出现（接口 events），
// 跟她们被告知的是同一批：事件认成哪样东西、待多久见 logic.js 的 modelOfEvent / activeEvents。没有事件就海上空着。
import * as THREE from 'three';
import { ROUTES, along,  LAYOUT, modelOfEvent } from './logic.js';
import { shipParts, birdParts, ROAD, HUANIAO, REEFS } from './scene-parts.js';
import { buildScenery } from './build.js';
import { BONFIRE, CASTLE_SPOTS, WATER_TOYS, castleParts, jetskiParts } from './park.js';
import { HILL, groundY, shorePoint } from './terrain.js';

const SHIP_KIND = { container: 'container', bigShipNight: 'bigShipNight', ferry: 'ferry', pilot: 'pilot', tanker: 'tanker', supplyBoat: 'supply' };

export function createSeaLife(scene) {
  const group = new THREE.Group();
  group.name = 'sealife';
  scene.add(group);
  const cache = new Map();
  const model = (kind) => { if (!cache.has(kind)) cache.set(kind, buildScenery(kind.startsWith('bird:') ? [] : shipParts(kind), { name: `ship:${kind}` }));

 return cache.get(kind).clone(); };

  // 鸟：身子一块 + 两只翅膀（各一块，扇的时候转）
  const birdCache = new Map();
  function bird(kind) {
    if (!birdCache.has(kind)) { const p = birdParts(kind); birdCache.set(kind, { body: buildScenery(p.body, { name: `bird:${kind}` }), wing: buildScenery(p.wing, { name: `wing:${kind}` }) }); }

    const c = birdCache.get(kind);
    const g = new THREE.Group();
    g.add(c.body.clone());
    const l = c.wing.clone(), r = c.wing.clone();
    r.scale.x = -1;
    g.add(l, r);
    g.userData.wings = [l, r];

    return g;
  }

  const flap = (g, t, speed = 7, amp = 0.5) => { const a = Math.sin(t * speed) * amp; g.userData.wings[0].rotation.z = a; g.userData.wings[1].rotation.z = -a; };

  const live = new Map(); // key → { obj, ev, kind }
  let night = false, seaY = 0;
  const SPRAY = 180;
  let sprayTex = null;

  function spawn(ev) {
    const m = ev.model;

    if (SHIP_KIND[m]) return model(SHIP_KIND[m]);
    if (m === 'fishingBoats' || m === 'fishingLights') {
      const g = new THREE.Group();
      const n = m === 'fishingLights' ? 12 : 3;

      for (let i = 0; i < n; i++) {
        const b = model('fishingBoat');
        const a = i * 2.4;
        b.position.set(m === 'fishingLights' ? Math.cos(a) * (60 + i * 25) : i * 22 - 22, 0, m === 'fishingLights' ? Math.sin(a) * 50 : i * 9);
        b.rotation.y = a;
        g.add(b);
      }

      if (m === 'fishingBoats') for (let i = 0; i < 5; i++) { const gl = bird('gull'); gl.userData.circle = [i * 1.3, 8 + i * 1.5, 6 + i]; g.add(gl); }

      return g;
    }

    if (m === 'gullOnRail') { const g = bird('gull'); g.scale.setScalar(1);

 return g; }

    if (m === 'geese') { const g = new THREE.Group();

 for (let i = 0; i < 9; i++) { const b = bird('goose'); const k = Math.ceil(i / 2) * (i % 2 ? 1 : -1); b.position.set(k * 3.2, 0, -Math.abs(k) * 3.4); g.add(b); }

 return g; }

    if (m === 'cormorants') { const g = new THREE.Group();

 for (let i = 0; i < 4; i++) { const b = bird('cormorant'); b.position.set(i * 2.5, Math.sin(i) * 0.6, i * 3); g.add(b); }

 return g; }

    if (m === 'lostBird') return bird('small');
    if (m === 'porpoise') {
      const g = new THREE.Group();
      const back = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.32, 6, 12, Math.PI), new THREE.MeshLambertMaterial({ color: '#5d6670', flatShading: true }));
      const fin = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.4, 4), back.material);
      fin.position.set(0, 1.45, 0);
      g.add(back, fin);

      return g;
    }

    if (m === 'surf') { // 浪拍礁石：南边几块礁上一阵一阵溅起白沫
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPRAY * 3), 3));

      if (!sprayTex) { // 圆的、边上发虚，不然是一个个小方块
        const c = document.createElement('canvas');
        c.width = c.height = 32;
        const g = c.getContext('2d'), grad = g.createRadialGradient(16, 16, 1, 16, 16, 15);
        grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.5, 'rgba(255,255,255,0.7)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
        sprayTex = new THREE.CanvasTexture(c);
      }

      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#f4f8fa', map: sprayTex, size: 0.7, transparent: true, opacity: 0.85, depthWrite: false }));
      pts.frustumCulled = false;

      return pts;
    }

    return null;
  }

  /** 白沫一帧：每个点属于一块礁，一阵浪起来（phase 0～1）抛上去再落回海面。 */
  function sprayTick(obj, t) {
    const a = obj.geometry.attributes.position;
    const reefs = REEFS.filter(([, z]) => z > 0);

    for (let i = 0; i < SPRAY; i++) {
      const [rx, rz, rr] = reefs[i % reefs.length];
      const s = (i * 2.399) % 6.283;
      const beat = t / 3.4 + (i % reefs.length) * 0.37 + (i % 7) * 0.012;
      const ph = beat % 1;
      const out = rr * (0.8 + ph * 1.1);
      a.setXYZ(i, rx + Math.cos(s) * out, seaY + Math.max(0, 4 * ph * (1 - ph)) * (2.4 + (i % 5) * 0.7), rz + Math.sin(s) * out);
    }

    a.needsUpdate = true;
  }

  /** 新数据：active（activeEvents）、night。 */
  function update(active, { isNight, level }) {
    night = isNight; seaY = level;
    const want = new Set(active.map((e) => e.key));

    for (const [k, v] of live) if (!want.has(k)) { group.remove(v.obj); live.delete(k); }

    for (const ev of active) {
      if (live.has(ev.key)) { Object.assign(live.get(ev.key), { ev, t0: performance.now() / 1000 }); continue; } // 新进度来了，从这一刻接着插

      const obj = spawn(ev);

      if (!obj) continue;

      obj.name = `event:${ev.model}`;
      group.add(obj);
      live.set(ev.key, { obj, ev, t0: performance.now() / 1000 });
    }
  }


  // ── 岛上的活物和玩具（2026-11-10）：林子上空的小鸟、沙滩上的海鸥，水上摩托、浮球、沙堡、篝火、风筝。真有人在玩才动 ──
  const fun = new THREE.Group();
  fun.name = 'fun';
  group.add(fun);
  const FLY = [['sparrow', HILL.x - 8, HILL.z, 20, 15, 0.35], ['bluebird', HILL.x + 12, HILL.z + 6, 16, 17, -0.42], ['oriole', HILL.x, HILL.z - 8, 24, 19, 0.28]];
  const flyers = [];

  for (let i = 0; i < 12; i++) { const [kind, cx, cz, r, h, sp] = FLY[i % FLY.length]; const b = bird(kind); b.userData.fly = { cx, cz, r: r + (i % 4) * 2.5, h: h + (i % 3), sp, ph: i * 0.9 }; fun.add(b); flyers.push(b); }

  for (let i = 0; i < 5; i++) { const b = bird('gull'); b.userData.fly = { cx: BONFIRE.x + 8, cz: BONFIRE.z + 16, r: 16 + i * 3, h: 8 + i * 1.5, sp: 0.5, ph: i * 1.3 }; fun.add(b); flyers.push(b); }

  const skis = WATER_TOYS.skis.map((s) => { const m = buildScenery(jetskiParts(s.c), { name: `jetski:${  s.c}` }); m.rotation.y = s.yaw; fun.add(m);

 return { ...s, m }; });
  const buoyMat = new THREE.MeshLambertMaterial({ color: '#e8833a', flatShading: true }), buoyGeo = new THREE.SphereGeometry(0.42, 8, 6);
  const buoys = WATER_TOYS.buoys.map(([x, z]) => { const m = new THREE.Mesh(buoyGeo, buoyMat); m.position.set(x, 0, z); fun.add(m);

 return m; });
  const castles = CASTLE_SPOTS.map(([x, y, z]) => { const m = buildScenery(castleParts(), { name: 'castle' }); m.position.set(x, y, z); m.visible = false; fun.add(m);

 return m; });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.6, 7), new THREE.MeshBasicMaterial({ color: '#ffb04a' }));
  flame.position.set(BONFIRE.x, BONFIRE.y + 0.85, BONFIRE.z);
  flame.visible = false;
  fun.add(flame);
  const kite = new THREE.Group();
  const kiteFace = new THREE.Mesh(new THREE.ConeGeometry(1.1, 0.02, 4), new THREE.MeshLambertMaterial({ color: '#e8533a', flatShading: true, side: THREE.DoubleSide }));
  kiteFace.rotation.x = Math.PI / 2;
  kite.add(kiteFace);
  kite.visible = false;
  fun.add(kite);
  const kiteLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: '#f0efe6' }));
  kiteLine.visible = false;
  kiteLine.frustumCulled = false;
  fun.add(kiteLine);
  let riding = 0, flying = false; // riding：几个人在骑水上摩托（12-16 三台，一人骑一台）

  /** 摩托系在水边：潮涨潮落跟着水线走，离沙滩总是几步路。out：同一边第二台再往外挪几米。 */
  function mooring(deg, out = 0) {
    for (let d = 34; d > -40; d -= 1) { const [x, z] = shorePoint(deg, d);

 if (groundY(x, z) < seaY - 0.28) return shorePoint(deg, d - 2 - out); }

    return shorePoint(deg, -40 - out);
  }

  /** 新数据：snap.outdoor（沙堡、篝火）、snap.where（谁在玩什么）。 */
  function updateFun(outdoor, where) {
    for (const s of skis) [s.x, s.z] = mooring(s.deg, s.out);

    const list = outdoor?.castles || [], spots = new Set(Object.values(where || {}).map((w) => w?.spot));

    for (const [i, m] of castles.entries()) { m.visible = i < list.length;

 if (list[i]) m.scale.setScalar(0.7 + list[i].size * 0.45); }

    flame.visible = Boolean(outdoor?.fire);
    riding = Object.values(where || {}).filter((w) => w?.spot === '水上摩托上').length;
    flying = spots.has('草地中间');
    kite.visible = flying; kiteLine.visible = flying;
  }

  function funTick(t) {
    for (const b of flyers) { const f = b.userData.fly, a = t * f.sp + f.ph; b.visible = !night;

 if (night) continue;

 b.position.set(f.cx + Math.cos(a) * f.r, f.h + Math.sin(t * 0.9 + f.ph) * 1.2, f.cz + Math.sin(a) * f.r); b.rotation.y = -a + (f.sp > 0 ? 0 : Math.PI); flap(b, t + f.ph, 9, 0.5); }

    for (const [i, s] of skis.entries()) { const ride = i < riding, a = t * 0.55 + i * 0.8, x = s.x + (ride ? Math.cos(a) * 16 - 16 : 0), z = s.z + (ride ? Math.sin(a) * 16 : 0); s.m.position.set(x, Math.max(seaY, groundY(x, z) + 0.05) + Math.sin(t * 1.1 + i) * 0.06, z);

 s.m.rotation.y = ride ? -a : s.yaw; } // 不骑了转回系着的朝向

    for (const m of buoys) m.position.y = Math.max(seaY + 0.1, groundY(m.position.x, m.position.z) + 0.3) + Math.sin(t + m.position.x) * 0.08;

    if (flame.visible) flame.scale.set(1 + Math.sin(t * 9) * 0.1, 1 + Math.sin(t * 13) * 0.18, 1 + Math.cos(t * 11) * 0.1);
    if (flying) { const gx = 48, gz = 10, gy0 = groundY(gx, gz) + 1.2, kx = gx + 18 + Math.sin(t * 0.7) * 3, ky = gy0 + 22 + Math.sin(t * 1.1) * 2, kz = gz - 10 + Math.cos(t * 0.5) * 3; kite.position.set(kx, ky, kz); kite.rotation.z = Math.sin(t * 1.3) * 0.25; kiteLine.geometry.setFromPoints([new THREE.Vector3(gx, gy0, gz), new THREE.Vector3(kx, ky, kz)]); }
  }

  const gy = LAYOUT.floors[4];
  function tick(dt, t) {
    funTick(t);

    for (const { obj, ev, t0 } of live.values()) {
      // 船的灯只在夜里亮
      obj.traverse((o) => { if (o.name?.endsWith(':glow')) o.visible = night; });
      const m = ev.model;
      // 进度按真实时间往前走（数据 30 秒才刷一次，这里接着插）
      const mins = modelOfEvent(ev.text)?.mins || 0;
      const prog = Math.min(1, ev.progress + (mins ? (performance.now() / 1000 - t0) / (mins * 60) : 0));
      const bob = Math.sin(t * 0.8 + ev.at) * 0.25;

      if (m === 'surf') sprayTick(obj, t);
      else if (ROUTES[m] && m !== 'geese' && m !== 'cormorants' && m !== 'fishingBoats' && m !== 'supplyBoat') {
        const { p, head } = along(ROUTES[m], prog);
        obj.position.set(p[0], seaY + bob, p[2]); obj.rotation.y = (-(head) * Math.PI) / 180 + Math.PI;
      } else switch (m) {
 case 'supplyBoat': { // 先开过来，到了就靠在码头边
        const { p, head } = along([ROUTES.supplyBoat[0], [ROAD.pier[1][0] + 4, -2, ROAD.pier[1][2] + 4]], prog, { arriveBy: 0.25 });
        obj.position.set(p[0], seaY + bob * 0.5, p[2]); obj.rotation.y = prog >= 0.25 ? Math.PI / 2 : (-(head) * Math.PI) / 180 + Math.PI;
      
 break;
 }

 case 'fishingBoats': { // 回港：往对面花鸟岛的渔村开
        const { p, head } = along([ROUTES.fishingBoats[0], [HUANIAO.village[0] - 80, -2, HUANIAO.village[2] + 40]], prog);
        obj.position.set(p[0], seaY + bob, p[2]); obj.rotation.y = (-(head) * Math.PI) / 180 + Math.PI;

        for (const c of obj.children) if (c.userData.circle) { const [ph, r, h] = c.userData.circle; c.position.set(Math.cos(t * 0.8 + ph) * r, h, Math.sin(t * 0.8 + ph) * r - 6); c.rotation.y = -(t * 0.8 + ph); flap(c, t, 6, 0.35); }
      
 break;
 }

 case 'fishingLights': {
        obj.position.set(-260, seaY + bob * 0.6, 980);
      
 break;
 }

 case 'tanker': {
        obj.position.set(-760, seaY + bob * 0.3, 1100); obj.rotation.y = 0.6;
      
 break;
 }

 case 'gullOnRail': { // 落在外廊栏杆上，歪头往灯室里看
        const a = (205 * Math.PI) / 180;
        obj.position.set(Math.sin(a) * 3.55, gy + 1.12, -Math.cos(a) * 3.55);
        obj.rotation.y = -a + Math.PI; obj.rotation.z = Math.sin(t * 0.7) > 0.6 ? 0.35 : 0;
        flap(obj, t, 0, 0);

 for (const w of obj.userData.wings) { w.rotation.z = 0; w.scale.x = w.scale.x < 0 ? -0.4 : 0.4; }
      
 break;
 }

 case 'geese': 
 case 'cormorants': {
        const { p, head } = along(ROUTES[m], prog);
        obj.position.set(p[0], m === 'cormorants' ? seaY + 1.5 + Math.sin(t * 2) * 0.4 : p[1], p[2]); obj.rotation.y = (-(head) * Math.PI) / 180 + Math.PI;

        for (const c of obj.children) if (c.userData.wings) flap(c, t + c.position.x, m === 'geese' ? 4 : 9, 0.45);
      
 break;
 }

 case 'lostBird': { // 夜里绕着灯打转
        const a = t * 1.6;
        obj.position.set(Math.cos(a) * 4.5, gy + 1.8 + Math.sin(t * 3) * 0.4, Math.sin(a) * 4.5); obj.rotation.y = -a; flap(obj, t, 14, 0.6);
      
 break;
 }

 case 'porpoise': { // 隔一会儿灰背一拱
        const cyc = (t % 9) / 9;
        obj.visible = cyc < 0.25;
        obj.position.set(140 + Math.floor(t / 9) % 3 * 12, seaY - 1.1 + Math.sin(cyc * 4 * Math.PI) * 0.9, 330);
        obj.rotation.set(0, 0.4, (cyc - 0.12) * 4);
      
 break;
 }
 // No default
 }
    }
  }

  /** 这件事此刻在场景里哪儿（守灯时转过去看）：[x, y, z]，场景里没有实物的（流星、雾笛）给 null。 */
  const pos = new THREE.Vector3();
  function whereIs(key) {
    const v = live.get(key);

    if (!v || v.ev.model === 'surf') return v ? [14, seaY + 1.5, 24] : null;

    v.obj.getWorldPosition(pos);

    return [pos.x, pos.y, pos.z];
  }

  return { group, update, updateFun, tick, live, whereIs };
}


export {BASE_Y as PEOPLE_BASE_Y} from './logic.js';
