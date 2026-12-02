// 3D 家：天。天色按真实太阳高度；太阳、月亮、亮星、行星按 src/sky.js 算的真方位（接口 sky 字段）放；
// 月相不是贴图，是拿真实的太阳方向去照月球自己算出来的；云量、雨、雾按主人所在城市天气；彩虹、流星只在海上的事里有、或者流星雨日子里才画。
// 亮星、行星是接口给的真方位。11-10 老大嫌夜里看不到星星：真亮星一晚只有二十来颗，再铺一层暗星和银河当底，固定种子排的，跟着真实恒星时转。
import * as THREE from 'three';
import { dirOf, skyColors, starSize } from './logic.js';

const R = 1800; // 天球半径（米）

export function createSky(scene) {
  const group = new THREE.Group();
  group.name = 'sky';
  scene.add(group);

  // 天穹：地平线到天顶渐变，太阳那边亮一圈
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { zenith: { value: new THREE.Color('#2f74cc') }, horizon: { value: new THREE.Color('#bcd8ef') }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, glow: { value: 0.5 }, glowColor: { value: new THREE.Color('#ffd9a0') }, haze: { value: 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: `uniform vec3 zenith; uniform vec3 horizon; uniform vec3 sunDir; uniform float glow; uniform vec3 glowColor; uniform float haze; varying vec3 vDir;
      void main(){ float h = max(vDir.y, 0.0); vec3 c = mix(horizon, zenith, pow(h, 0.55));
        if (vDir.y < 0.0) c = horizon * 0.92;
        float s = max(dot(normalize(vDir), sunDir), 0.0); c += glowColor * glow * (pow(s, 8.0) * 0.55 + pow(s, 64.0) * 0.6);
        c = mix(c, horizon, haze * (1.0 - smoothstep(0.0, 0.9, vDir.y) * 0.35));
        gl_FragColor = vec4(c, 1.0); }`
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 16), domeMat);
  dome.name = 'sky:dome'; dome.renderOrder = -10; dome.frustumCulled = false;
  group.add(dome);

  // 太阳
  const sun = new THREE.Mesh(new THREE.SphereGeometry(34, 24, 12), new THREE.MeshBasicMaterial({ color: '#fff3d6', fog: false, toneMapped: false })); // 11-10 老大：看不到太阳。按比例太小、又跟天色差不多，放大再加一圈光晕
  sun.name = 'sky:sun';
  group.add(sun);
  const haloCanvas = document.createElement('canvas');
  haloCanvas.width = haloCanvas.height = 128;
  { const c = haloCanvas.getContext('2d'), g = c.createRadialGradient(64, 64, 4, 64, 64, 64); g.addColorStop(0, 'rgba(255,245,220,.5)'); g.addColorStop(0.2, 'rgba(255,232,190,.28)'); g.addColorStop(1, 'rgba(255,220,160,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); }
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(haloCanvas), transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
  halo.name = 'sky:sunHalo';
  halo.scale.setScalar(430);
  group.add(halo);

  // 月亮：被真实太阳方向照亮的一面亮，另一面只有一点地照
  const moonMat = new THREE.ShaderMaterial({
    fog: false, transparent: true,
    uniforms: { sunDir: { value: new THREE.Vector3(1, 0, 0) }, alpha: { value: 1 } },
    vertexShader: 'varying vec3 vN; void main(){ vN = normalize((modelMatrix * vec4(normal,0.0)).xyz); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 sunDir; uniform float alpha; varying vec3 vN;
      void main(){ float l = smoothstep(-0.04, 0.12, dot(normalize(vN), sunDir)); vec3 c = mix(vec3(0.07,0.08,0.1), vec3(0.98,0.96,0.88), l); gl_FragColor = vec4(c, alpha); }`
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(24, 28, 18), moonMat);
  moon.name = 'sky:moon';
  group.add(moon);

  // 星星和行星：一批点，一次画
  const starGeo = new THREE.BufferGeometry();
  const starMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    uniforms: { fade: { value: 1 }, time: { value: 0 } },
    vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC; uniform float time;
      void main(){ vC = color * (0.85 + 0.15 * sin(time * 3.0 + position.x * 0.01)); vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; gl_Position.z = gl_Position.w * 0.9999; gl_PointSize = size; }`,
    fragmentShader: 'uniform float fade; varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); gl_FragColor = vec4(vC * a * fade, a * fade); }'
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'sky:stars'; stars.frustumCulled = false;
  group.add(stars);

  // 暗星和银河：赤道坐标系里排好，整层跟着恒星时转
  const faint = (() => {
    const pts = [], sizes = [], cols = [], rnd = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
    const push = (v, size, b) => { pts.push(...v.toArray()); sizes.push(size); cols.push(b, b, b * 0.96); };

    for (let i = 0; i < 1100; i++) { const y = rnd(i, 1) * 2 - 1, a = rnd(i, 2) * Math.PI * 2, c = Math.sqrt(1 - y * y); push(new THREE.Vector3(c * Math.cos(a), y, c * Math.sin(a)).multiplyScalar(R * 0.87), 2 + rnd(i, 3) * 1.9, 0.72 + rnd(i, 4) * 0.28); }

    return { pts, sizes, cols };
  })();
  const faintGeo = new THREE.BufferGeometry();
  faintGeo.setAttribute('position', new THREE.Float32BufferAttribute(faint.pts, 3));
  faintGeo.setAttribute('size', new THREE.Float32BufferAttribute(faint.sizes, 1));
  faintGeo.setAttribute('color', new THREE.Float32BufferAttribute(faint.cols, 3));
  const faintStars = new THREE.Points(faintGeo, starMat);
  faintStars.name = 'sky:faintStars'; faintStars.frustumCulled = false; faintStars.visible = false;
  group.add(faintStars);
  const milkyPts = [], milkySizes = [], milkyCols = [];
  { const rnd = (i, k) => { const x = Math.sin(i * 73.3 + k * 197.9) * 24634.6345; return x - Math.floor(x); };
    const pole = new THREE.Vector3(Math.cos(0.4735) * Math.cos(3.366), Math.sin(0.4735), Math.cos(0.4735) * Math.sin(3.366)), u = new THREE.Vector3(0, 1, 0).cross(pole).normalize(), w = pole.clone().cross(u);

    for (let i = 0; i < 5200; i++) { const a = rnd(i, 1) * Math.PI * 2, lat = (rnd(i, 2) + rnd(i, 3) + rnd(i, 4) - 1.5) * 0.28, v = u.clone().multiplyScalar(Math.cos(a) * Math.cos(lat)).addScaledVector(w, Math.sin(a) * Math.cos(lat)).addScaledVector(pole, Math.sin(lat)).multiplyScalar(R * 0.86); milkyPts.push(...v.toArray()); const haze = i % 3 === 0; milkySizes.push(haze ? 44 + rnd(i, 5) * 60 : 1.8 + rnd(i, 5) * 1.8); const b = haze ? 0.016 + rnd(i, 6) * 0.022 : 0.5 + rnd(i, 6) * 0.45; milkyCols.push(b, b, b * 1.12); } }
  const milkyGeo = new THREE.BufferGeometry();
  milkyGeo.setAttribute('position', new THREE.Float32BufferAttribute(milkyPts, 3));
  milkyGeo.setAttribute('size', new THREE.Float32BufferAttribute(milkySizes, 1));
  milkyGeo.setAttribute('color', new THREE.Float32BufferAttribute(milkyCols, 3));
  const milky = new THREE.Points(milkyGeo, starMat);
  milky.name = 'sky:milky'; milky.frustumCulled = false; milky.visible = false;
  group.add(milky);
  /** 恒星时（度），nowReal 是真实毫秒。 */
  const siderealDeg = (nowReal) => ((280.46 + 360.98565 * (nowReal / 86_400_000 + 2440587.5 - 2451545)) + 122.67) % 360;
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -((90 - 30.85) * Math.PI) / 180), spin = new THREE.Quaternion(), POLE = new THREE.Vector3(0, 1, 0);

  // 云：一团团低多边形，实例化一次画；数量按云量
  const puff = new THREE.IcosahedronGeometry(1, 1);
  const cloudGeo = (() => {
    const parts = [[0, 0, 0, 1], [1.1, -0.15, 0.2, 0.75], [-1.05, -0.2, -0.1, 0.8], [0.3, 0.35, -0.4, 0.7], [-0.4, 0.2, 0.5, 0.65]];
    const geos = parts.map(([x, y, z, s]) => puff.clone().scale(s, s * 0.6, s).translate(x, y, z));
    const pos = [];
    for (const g of geos) pos.push(...g.attributes.position.array);
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.computeVertexNormals();
    return out;
  })();
  const MAX_CLOUDS = 40;
  const cloudMat = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true, transparent: true, opacity: 0.92 });
  const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, MAX_CLOUDS);
  clouds.name = 'sky:clouds'; clouds.count = 0; clouds.frustumCulled = false;
  group.add(clouds);
  const cloudSeeds = Array.from({ length: MAX_CLOUDS }, (_, i) => { const h = (k) => { const x = Math.sin(i * 91.7 + k * 13.3) * 43758.5453; return x - Math.floor(x); }; return { a: h(1) * Math.PI * 2, d: 300 + h(2) * 1100, y: 260 + h(3) * 220, s: 40 + h(4) * 70, rot: h(5) * Math.PI }; });

  // 雨：一盒子雨丝跟着镜头
  const RAIN = 2400;
  const rainPos = new Float32Array(RAIN * 6);
  for (let i = 0; i < RAIN; i++) { const x = (Math.random() - 0.5) * 120, y = Math.random() * 60, z = (Math.random() - 0.5) * 120; rainPos.set([x, y, z, x - 0.15, y - 1.1, z], i * 6); }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: '#c8d4e0', transparent: true, opacity: 0.45 }));
  rain.name = 'sky:rain'; rain.visible = false; rain.frustumCulled = false;
  scene.add(rain);

  // 彩虹：太阳对面一道弧（只有海上的事里「雨停了，东边海上挂了一道彩虹」时）
  const bowMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, uniforms: { alpha: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform float alpha; varying vec2 vUv;
      vec3 hue(float h){ return clamp(abs(mod(h*6.0+vec3(0.0,4.0,2.0),6.0)-3.0)-1.0, 0.0, 1.0); }
      void main(){ float t = vUv.y; gl_FragColor = vec4(hue(0.78 * t), alpha * sin(t * 3.14159) * 0.55); }`
  });
  const rainbow = new THREE.Mesh(new THREE.RingGeometry(380, 430, 64, 1, 0, Math.PI), bowMat);
  rainbow.name = 'sky:rainbow'; rainbow.visible = false;
  group.add(rainbow);

  // 流星：一条会淡掉的线
  const meteorGeo = new THREE.BufferGeometry();
  meteorGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const meteor = new THREE.Line(meteorGeo, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, fog: false }));
  meteor.name = 'sky:meteor'; meteor.frustumCulled = false;
  group.add(meteor);
  let meteorT = -1, meteorNext = 3, meteorFrom = new THREE.Vector3(), meteorTo = new THREE.Vector3();

  const state = { colors: skyColors(30, 0), sunDir: new THREE.Vector3(0, 1, 0), moonDir: new THREE.Vector3(0, -1, 0), night: false, meteorRate: 0, rainbowOn: false, flags: null, starsOn: false };
  const v = (arr) => new THREE.Vector3(...arr);

  /** 新数据来了：sky（接口的 sky）、flags（logic.weatherFlags）、active（logic.activeEvents）。 */
  function update(snap, flags, active) {
    const sk = snap.sky || {};
    const sunAlt = Number(sk.sun?.alt ?? 30), sunAz = Number(sk.sun?.az ?? 180);
    state.flags = flags;
    const mo = sk.moon || {};
    state.colors = skyColors(sunAlt, flags.cloud, mo.up ? (Number(mo.illum) || 0) * Math.min(1, Math.max(0, Number(mo.alt) || 0) / 25) : 0);
    { // 11-10 老大：夜空亮一点。海岛没光污染，夜里是深蓝，不是一团黑
      const k = Math.max(0, Math.min(1, (-sunAlt - 2) / 10)) * (1 - flags.cloud / 170), lift = (hex, to, a) => `#${new THREE.Color(hex).lerp(new THREE.Color(to), a).getHexString()}`;

      if (k > 0) state.colors = { ...state.colors, zenith: lift(state.colors.zenith, '#2d4f96', k), horizon: lift(state.colors.horizon, '#5472a6', k), sea: lift(state.colors.sea, '#1f3a6b', k * 0.8) };
    }
    state.sunDir.copy(v(dirOf(sunAz, sunAlt)));
    state.night = sunAlt < -2;
    domeMat.uniforms.zenith.value.set(state.colors.zenith);
    domeMat.uniforms.horizon.value.set(state.colors.horizon);
    domeMat.uniforms.sunDir.value.copy(state.sunDir);
    domeMat.uniforms.glow.value = flags.blocked ? 0.08 : Math.max(0, Math.min(1, (sunAlt + 8) / 12)) * (1 - flags.cloud / 140);
    domeMat.uniforms.glowColor.value.set(sunAlt < 8 ? '#ffb070' : '#fff1d0');
    domeMat.uniforms.haze.value = flags.fog ? 0.92 : flags.rain ? 0.45 : 0; // 雾里、雨里天跟海连成一片
    sun.position.copy(state.sunDir).multiplyScalar(R * 0.92);
    sun.visible = sunAlt > -1.5 && !flags.blocked && !flags.fog;
    sun.material.color.set(sunAlt < 6 ? '#ffc58a' : '#fffdf2');
    halo.position.copy(sun.position);
    halo.visible = sun.visible;
    halo.material.color.set(sunAlt < 6 ? '#ffb070' : '#ffe9c4');
    halo.material.opacity = flags.cloud > 50 ? 0.65 : 0.9;

    const m = sk.moon || {};
    state.moonDir.copy(v(dirOf(Number(m.az ?? 0), Number(m.alt ?? -30))));
    moon.position.copy(state.moonDir).multiplyScalar(R * 0.9);
    moon.visible = Boolean(m.visible);
    moonMat.uniforms.sunDir.value.copy(state.sunDir);
    moonMat.uniforms.alpha.value = sunAlt > 0 ? 0.55 : flags.cloud > 60 ? 0.75 : 1;
    moon.lookAt(0, 0, 0);

    // 星星、行星：接口给的才画
    const pts = [], sizes = [], cols = [];
    const add = (az, alt, mag, c) => { pts.push(...dirOf(az, alt).map((x) => x * R * 0.88)); sizes.push(Math.max(3.4, starSize(mag) * 2.3) * (devicePixelRatio > 1 ? 1.4 : 1)); cols.push(...c); };
    for (const s of sk.stars || []) add(s.az, s.alt, s.mag, [1, 0.98, 0.94]);
    for (const p of sk.planets || []) if (p.visible) add(p.az, p.alt, p.mag, p.name === '火星' ? [1, 0.7, 0.55] : [1, 0.95, 0.8]);
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    starGeo.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
    starGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    state.starsOn = Boolean(sk.visible) && pts.length > 0;
    stars.visible = state.starsOn;
    faintStars.visible = state.starsOn;
    milky.visible = state.starsOn && Boolean(sk.milkyWay);
    spin.setFromAxisAngle(POLE, (-siderealDeg(Number(snap.realNow) || Date.now()) * Math.PI) / 180);
    faintStars.quaternion.copy(tilt).multiply(spin);
    milky.quaternion.copy(faintStars.quaternion);
    starMat.uniforms.fade.value = sk.light === 'twilight' ? 0.5 : flags.cloud > 50 ? 0.7 : 1;

    // 云
    const n = Math.round((flags.cloud / 100) * MAX_CLOUDS);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const c = cloudSeeds[i];
      dummy.position.set(Math.cos(c.a) * c.d, c.y - (flags.cloud > 80 ? 60 : 0), Math.sin(c.a) * c.d);
      dummy.scale.set(c.s, c.s, c.s); dummy.rotation.set(0, c.rot, 0); dummy.updateMatrix();
      clouds.setMatrixAt(i, dummy.matrix);
    }
    clouds.count = n;
    clouds.instanceMatrix.needsUpdate = true;
    const dayL = state.colors.light;
    cloudMat.color.set(flags.rain || flags.cloud > 85 ? '#8d939a' : '#ffffff').multiplyScalar(0.25 + dayL * 0.8);
    if (sunAlt > -6 && sunAlt < 6 && !flags.blocked) cloudMat.color.lerp(new THREE.Color('#f0a070'), 0.35);

    rain.visible = flags.rain;
    rain.material.opacity = flags.heavy ? 0.6 : 0.4;

    state.rainbowOn = active.some((e) => e.model === 'rainbow') && sunAlt > 0;
    rainbow.visible = state.rainbowOn;
    if (state.rainbowOn) { const anti = state.sunDir.clone().multiplyScalar(-1); anti.y = 0; anti.normalize(); rainbow.position.copy(anti).multiplyScalar(1200).setY(-Math.max(0, sunAlt) * 18); rainbow.lookAt(0, rainbow.position.y, 0); }

    // 流星：流星雨日子里天又黑又晴，按 ZHR 偶尔一颗；海上的事里刚划过一颗也画一颗
    const mt = sk.meteor;
    state.meteorRate = (mt?.good ? Math.max(0.5, Number(mt.zhr) || 5) / 60 : 0) + (active.some((e) => e.model === 'meteor') ? 0.4 : 0);
  }

  const camPos = new THREE.Vector3();
  function tick(dt, t, camera) {
    starMat.uniforms.time.value = t;
    camera.getWorldPosition(camPos);
    group.position.copy(camPos).setY(0);
    if (rain.visible) {
      rain.position.set(camPos.x, 0, camPos.z);
      const a = rain.geometry.attributes.position.array, fall = dt * (state.flags?.heavy ? 34 : 24);
      for (let i = 0; i < a.length; i += 6) { a[i + 1] -= fall; a[i + 4] -= fall; if (a[i + 4] < -2) { a[i + 1] += 60; a[i + 4] += 60; } }
      rain.geometry.attributes.position.needsUpdate = true;
    }
    if (bowMat.uniforms.alpha.value !== (state.rainbowOn ? 1 : 0)) bowMat.uniforms.alpha.value += ((state.rainbowOn ? 1 : 0) - bowMat.uniforms.alpha.value) * Math.min(1, dt);
    // 流星
    if (meteorT >= 0) {
      meteorT += dt / 0.7;
      const a = meteor.geometry.attributes.position.array;
      const head = meteorFrom.clone().lerp(meteorTo, Math.min(1, meteorT)), tail = meteorFrom.clone().lerp(meteorTo, Math.max(0, meteorT - 0.35));
      a.set([tail.x, tail.y, tail.z, head.x, head.y, head.z]);
      meteor.geometry.attributes.position.needsUpdate = true;
      meteor.material.opacity = Math.max(0, 1 - meteorT) * 0.9;
      if (meteorT > 1.3) meteorT = -1;
    } else if (state.meteorRate > 0 && state.night && !state.flags?.blocked) {
      meteorNext -= dt;
      if (meteorNext <= 0) {
        meteorNext = (1 / state.meteorRate) * (0.4 + Math.random() * 1.2);
        const az = Math.random() * 360, alt = 30 + Math.random() * 40;
        meteorFrom.set(...dirOf(az, alt)).multiplyScalar(R * 0.85);
        meteorTo.set(...dirOf(az + 14 + Math.random() * 10, alt - 12 - Math.random() * 8)).multiplyScalar(R * 0.85);
        meteorT = 0;
      }
    }
  }

  return { group, update, tick, state };
}
