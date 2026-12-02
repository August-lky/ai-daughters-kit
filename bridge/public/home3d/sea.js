// 3D 家：海。一块大平面，顶点着色器里叠几层大涌；片元里再叠五层波纹、浪尖白沫、岸边的浪花和浅水颜色（2026-11-10 老大：海上全是蓝色，没有海浪）。
// 高度按真实潮汐（tideOf 的 level），浪大小按风级。颜色按天色；太阳或月亮在天上时，海面上一条亮带。雾按天气，跟场景的雾同一套参数。
import * as THREE from 'three';
import { seaLevel, waveStrength } from './logic.js';
import { GRID, groundY } from './terrain.js';

/** 海底高度图：片元里靠它知道离岸多近、水多深。 */
function shoreTexture() {
  const { x0, z0, cell, nx, nz } = GRID, w = nx + 1, h = nz + 1, data = new Uint8Array(w * h * 4);

  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (i + j * w) * 4; data[k] = Math.round(Math.max(0, Math.min(1, (groundY(x0 + i * cell, z0 + j * cell) + 8) / 16)) * 255); data[k + 3] = 255; }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;

  return tex;
}

export function createSea(scene) {
  const uniforms = {
    time: { value: 0 }, amp: { value: 0.35 }, level: { value: 0 },
    deep: { value: new THREE.Color('#1d4a6e') }, sky: { value: new THREE.Color('#bcd8ef') }, zenith: { value: new THREE.Color('#2f74cc') },
    lightDir: { value: new THREE.Vector3(0, 1, 0) }, lightColor: { value: new THREE.Color('#ffffff') }, spec: { value: 1 },
    fogColor: { value: new THREE.Color('#bcd8ef') }, fogDensity: { value: 0.0009 }, beam: { value: 0 }, beamDir: { value: new THREE.Vector3(1, 0, 0) }, beam2: { value: 0 }, beamDir2: { value: new THREE.Vector3(-1, 0, 0) },
    hole: { value: 0 }, // 剖开看看鱼间时，塔底那一圈海面挖掉（不然海水盖住屋子）
    shore: { value: shoreTexture() }, bounds: { value: new THREE.Vector4(GRID.x0, GRID.z0, GRID.nx * GRID.cell, GRID.nz * GRID.cell) }, dayLight: { value: 1 }
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `uniform float time; uniform float amp; uniform float level; varying vec3 vW; varying vec3 vN;
      float w(vec2 p, vec2 d, float k, float sp){ return sin(dot(p, d) * k + time * sp); }
      void main(){
        vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
        vec2 q = p.xz;
        vec2 d1 = normalize(vec2(0.8, 0.6)), d2 = normalize(vec2(-0.3, 1.0)), d3 = normalize(vec2(1.0, -0.4));
        float k1 = 0.09, k2 = 0.21, k3 = 0.5;
        float h = amp * (0.6 * w(q, d1, k1, 0.9) + 0.3 * w(q, d2, k2, 1.6) + 0.1 * w(q, d3, k3, 2.4));
        float fade = 1.0 - smoothstep(300.0, 1500.0, length(q));
        h *= fade;
        vec2 g = amp * fade * (0.6 * k1 * d1 * cos(dot(q,d1)*k1 + time*0.9) + 0.3 * k2 * d2 * cos(dot(q,d2)*k2 + time*1.6) + 0.1 * k3 * d3 * cos(dot(q,d3)*k3 + time*2.4));
        vN = normalize(vec3(-g.x, 1.0, -g.y));
        p.y = level + h;
        vW = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `uniform vec3 deep; uniform vec3 sky; uniform vec3 zenith; uniform vec3 lightDir; uniform vec3 lightColor; uniform float spec; uniform float time; uniform float amp; uniform float dayLight;
      uniform vec3 fogColor; uniform float fogDensity; uniform float beam; uniform vec3 beamDir; uniform float beam2; uniform vec3 beamDir2; uniform float hole; uniform sampler2D shore; uniform vec4 bounds; varying vec3 vW; varying vec3 vN;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
      void wave(vec2 q, vec2 d, float k, float sp, float wt, float fade, inout float h, inout vec2 g){ float a = dot(q, d) * k + time * sp; h += sin(a) * wt * fade; g += d * k * wt * fade * cos(a); }
      void main(){
        if (hole > 0.0 && length(vW.xz) < hole) discard;
        vec3 V = normalize(cameraPosition - vW);
        float d = length(cameraPosition - vW);
        vec2 q = vW.xz + vec2(vnoise(vW.xz * 0.028) + 0.5 * vnoise(vW.xz * 0.09), vnoise(vW.zx * 0.024) + 0.5 * vnoise(vW.zx * 0.083)) * 26.0; // 浪别排得笔直
        float patchy = 0.55 + 0.75 * vnoise(vW.xz * 0.018 + time * 0.02); // 一片浪大一片浪小
        float h = 0.0; vec2 g = vec2(0.0);
        wave(q, normalize(vec2(0.78, 0.62)), 0.33, 1.1, 1.0, 1.0 - smoothstep(500.0, 1400.0, d), h, g);
        wave(q, normalize(vec2(-0.35, 0.94)), 0.71, 1.7, 0.55, 1.0 - smoothstep(250.0, 700.0, d), h, g);
        wave(q, normalize(vec2(0.96, -0.28)), 1.5, 2.6, 0.3, 1.0 - smoothstep(120.0, 420.0, d), h, g);
        wave(q, normalize(vec2(-0.7, -0.71)), 3.2, 3.9, 0.16, 1.0 - smoothstep(50.0, 180.0, d), h, g);
        wave(q, normalize(vec2(0.2, 0.98)), 7.0, 5.6, 0.08, 1.0 - smoothstep(18.0, 70.0, d), h, g);
        h *= patchy; g *= patchy;
        vec3 N = normalize(vN + vec3(-g.x, 0.0, -g.y) * (0.06 + amp * 0.17));
        vec3 R = reflect(-V, N);
        float fres = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 refl = mix(sky, zenith, pow(max(R.y, 0.0), 0.5));
        vec3 c = mix(deep, refl, clamp(fres * 0.85 + 0.08, 0.0, 1.0));
        c *= 1.0 + h * 0.075; // 浪峰亮、浪谷暗
        vec2 uv = (vW.xz - bounds.xy) / bounds.zw;
        float ground = uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0 ? texture2D(shore, uv).r * 16.0 - 8.0 : -8.0;
        float dep = vW.y - ground;
        vec3 foamC = vec3(0.93, 0.96, 0.98) * (0.22 + 0.78 * dayLight);
        c = mix(c, vec3(0.16, 0.6, 0.64) * (0.3 + 0.7 * dayLight), (1.0 - smoothstep(0.0, 6.5, dep)) * 0.62); // 浅水发青
        if (hole <= 0.0) c = mix(c, vec3(0.74, 0.7, 0.54) * (0.3 + 0.7 * dayLight), (1.0 - smoothstep(0.0, 1.1, dep)) * 0.45); // 再浅看得见沙
        float crest = smoothstep(1.5 - amp * 0.55, 2.1, h) * smoothstep(0.52, 0.86, vnoise(q * 0.3 + time * 0.14)) * smoothstep(0.42, 0.7, vnoise(q * 0.07 - time * 0.03));
        c = mix(c, foamC, crest * 0.8 * (1.0 - smoothstep(220.0, 900.0, d)));
        float n = vnoise(q * 0.35 + vec2(time * 0.08, -time * 0.05));
        float lap = sin(dep * 3.2 - time * 1.3 + n * 5.0); // 一道道往岸上推
        float wetK = hole > 0.0 ? 0.0 : smoothstep(-0.7, -0.05, dep);
        float edge = wetK * clamp((1.0 - smoothstep(0.0, 1.7, dep)) * (0.42 + 0.58 * lap) * smoothstep(0.2, 0.62, n + 0.22) + (1.0 - smoothstep(0.0, 0.32, dep)) * 0.7, 0.0, 1.0);
        c = mix(c, foamC, edge * 0.88);
        float s = pow(max(dot(R, lightDir), 0.0), 220.0) * 2.2 + pow(max(dot(R, lightDir), 0.0), 18.0) * 0.25;
        c += lightColor * s * spec;
        vec3 toB = normalize(vec3(vW.x, 0.0, vW.z));
        float bb = (beam * pow(max(dot(toB, beamDir), 0.0), 60.0) + beam2 * pow(max(dot(toB, beamDir2), 0.0), 60.0)) * (1.0 - smoothstep(20.0, 900.0, length(vW.xz)));
        c += vec3(1.0, 0.9, 0.6) * bb * 0.35;
        float f = 1.0 - exp(-pow(fogDensity * d, 2.0));
        gl_FragColor = vec4(mix(c, fogColor, clamp(f, 0.0, 1.0)), 1.0);
      }`
  });
  const geo = new THREE.PlaneGeometry(3600, 3600, 220, 220);
  geo.rotateX(-Math.PI / 2);
  const sea = new THREE.Mesh(geo, mat);
  sea.name = 'sea'; sea.frustumCulled = false;
  scene.add(sea);

  /** sky：sky3d 的 state；flags：weatherFlags；fog：场景雾密度。 */
  function update(snap, flags, skyState, fogDensity) {
    uniforms.level.value = seaLevel(snap.tide?.level);
    uniforms.amp.value = 0.12 + waveStrength(flags) * 0.9;
    const c = skyState.colors;
    uniforms.dayLight.value = c.light;
    uniforms.deep.value.set(c.sea);
    uniforms.sky.value.set(c.horizon);
    uniforms.zenith.value.set(c.zenith);
    uniforms.fogColor.value.set(c.horizon);
    uniforms.fogDensity.value = fogDensity;
    const sunUp = skyState.sunDir.y > -0.02, moonUp = skyState.moonDir.y > 0 && Boolean(snap.sky?.moon?.visible);

    if (sunUp && !flags.blocked) { uniforms.lightDir.value.copy(skyState.sunDir); uniforms.lightColor.value.set(skyState.sunDir.y < 0.12 ? '#ffb27a' : '#fff4dc'); uniforms.spec.value = 1 - flags.cloud / 130; }
    else if (moonUp) { uniforms.lightDir.value.copy(skyState.moonDir); uniforms.lightColor.value.set('#dfe6f2'); uniforms.spec.value = Math.max(0.1, Number(snap.sky?.moon?.illum) || 0.2) * 0.7; }
    else uniforms.spec.value = 0;
  }

  function tick(dt, t) { uniforms.time.value = t; }

  const levelNow = () => uniforms.level.value;

  return { mesh: sea, update, tick, uniforms, levelNow };
}
