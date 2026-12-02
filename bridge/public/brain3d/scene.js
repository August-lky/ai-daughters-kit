// 3D 大脑页（2026-11-05）的画面：真实皮层网格当看不见的骨架，上面铺发光粒子和预先生成的光纤，记忆点按脑区挂在该在的那一片。
//
// 画法改自 memory-brain 仓库 dsh/dafeiyu-3d-brain/brain3d.py（MIT，见 third_party/dafeiyu-3d-brain/LICENSE）：
//   粒子着色器、光纤着色器、光晕边缘、舞台光环、星尘，基本照它的写法；
//   我们改的：记忆点按脑区挂（regions.js），不按哈希随便挂；皮层粒子按脑区上色、按亮度呼吸（最近经历多 → 海马亮，心情起伏大 → 杏仁核亮）；
//   深度网格和光晕合成一次画（少画一遍二十九万个三角形）；不要镜面地板（多画一遍整个场景）、不要运行时生成的节点丝线；
//   线只画数据层挑出来的最强那几条；手机关泛光、少画一半光纤；分辨率倍率封顶 1.5；切到后台停画。
// 皮层网格：Anderson Winkler，Brain for Blender，CC BY-SA 3.0（third_party/dafeiyu-3d-brain/cortex/LICENSE-ATTRIBUTION.md）。只在本机用。
import * as THREE from 'three';
import { OrbitControls } from '/vendor/three/addons/controls/OrbitControls.js';
import { EffectComposer } from '/vendor/three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '/vendor/three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '/vendor/three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '/vendor/three/addons/postprocessing/OutputPass.js';
import { REGION_IDS, buildPatches, placeNodes, cloudRegions, hash01 } from './regions.js';
import { nodeLook, hexRgb, densityScale, linkScales, strengthRgb } from './data.js';

export const isMobile = () => (globalThis.matchMedia?.('(pointer: coarse)').matches ?? false) || (globalThis.innerWidth || 1024) < 760;

const LIT_SUPPORT = new THREE.Color(2.2, 1.65, 0.45), LIT_AGAINST = new THREE.Color(2.4, 0.5, 0.45); // 信念亮起来的点：撑的金色、反的红色
const GOLD = new THREE.Color('#ffb43c'), VIOLET = new THREE.Color('#d53bff'), CYAN = new THREE.Color('#00dfff');
const MAX_REGIONS = 16;

// ── 着色器（粒子、光纤、边缘光照 dafeiyu-3d-brain；皮层粒子加了脑区上色） ──
const pointVertex = `
attribute float aSize; attribute float aAlpha; attribute vec3 aColor; attribute float aFlash;
varying vec3 vColor; varying float vAlpha; uniform float uDpr; uniform float uTime;
void main(){vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;
float f=aFlash>0.?.5+.5*sin(uTime*1.6+aFlash*6.283):0.;
float s=aSize*(1.+f*.35)*uDpr*9./max(1.,-mv.z);
gl_PointSize=clamp(s,1.5,60.);vColor=aColor*(1.+f*.4);vAlpha=min(1.,aAlpha+f*.2)*min(1.,s*s/2.25);}`;
const pointFragment = `
varying vec3 vColor; varying float vAlpha;
void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.||vAlpha<.005)discard;
float a=exp(-d*d*6.)*vAlpha;vec3 col=mix(vColor,vec3(2.),pow(max(0.,1.-d*3.),2.)*.10);
gl_FragColor=vec4(col,a);}`;
const cortexVertex = `
attribute float aSize; attribute float aSeed; attribute float aRegion;
uniform float uDpr; uniform float uTime; uniform vec3 uBase; uniform vec3 uRegColor[${MAX_REGIONS}]; uniform float uRegAct[${MAX_REGIONS}];
varying vec3 vColor; varying float vAlpha;
void main(){vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;
int r=int(aRegion+.5);vec3 base=aSeed>.91?vec3(0.,.87,1.):uBase;float act=0.;vec3 reg=base;
if(aRegion>-.5){for(int i=0;i<${MAX_REGIONS};i++){if(i==r){act=uRegAct[i];reg=uRegColor[i];}}}
float breath=.85+.15*sin(uTime*.7+aRegion*1.7);
vColor=mix(base,reg,.2+act*.6)*(.8+act*1.1*breath)*(aSeed>.99?1.6:1.);
float s=(.65+aSeed*1.6)*(1.+act*.4)*uDpr*9./max(1.,-mv.z);
vAlpha=(.18+aSeed*.28)*(1.+act*.8*breath)*min(1.,s*s/2.25);
gl_PointSize=clamp(s,1.5,50.);}`;
const fiberVertex = `
attribute float aAlong;attribute float aSeed;
varying float vAlong;varying float vSeed;varying float vDepth;
void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vAlong=aAlong;vSeed=aSeed;vDepth=-mv.z;gl_Position=projectionMatrix*mv;}`;
const fiberFragment = `
uniform float uTime;uniform float uPower;uniform vec3 uColor;
varying float vAlong;varying float vSeed;varying float vDepth;
void main(){float wave=fract(vAlong*.65-uTime*(.08+vSeed*.045)+vSeed);
float pulse=pow(max(0.,1.-abs(wave-.5)*8.),6.);
float tip=pow(max(0.,sin(vAlong*3.14159)),.35);
float depth=clamp(1.40-vDepth*.065,.40,1.);
vec3 color=vSeed>.96?vec3(.015,.74,1.3):uColor;
float opacity=(.018+pulse*.19)*depth*(.35+tip*.65)*uPower;
gl_FragColor=vec4(color*(1.1+pulse*1.2),opacity);}`;
const auraVertex = `varying vec3 vNormal;varying vec3 vView;
void main(){vec4 mv=modelViewMatrix*vec4(position+normal*.012,1.);vView=-mv.xyz;vNormal=normalize(normalMatrix*normal);gl_Position=projectionMatrix*mv;}`;
const auraFragment = `varying vec3 vNormal;varying vec3 vView;uniform vec3 uColor;
void main(){float rim=pow(1.-abs(dot(normalize(vNormal),normalize(vView))),2.8);
gl_FragColor=vec4(mix(uColor,vec3(.08,.7,1.),.32)*(.5+rim*.9),rim*.035);}`;

function pointsGeometry(positions, colors, sizes, alphas, flashes) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions instanceof Float32Array ? positions : new Float32Array(positions), 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(colors), 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(sizes), 1));
  g.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(alphas), 1));
  g.setAttribute('aFlash', new THREE.BufferAttribute(new Float32Array(flashes || sizes.length), 1));
  return g;
}
const additive = (extra) => ({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...extra });
const pointsMaterial = (dpr, depthTest = true) => new THREE.ShaderMaterial({ uniforms: { uDpr: { value: dpr }, uTime: { value: 0 } }, vertexShader: pointVertex, fragmentShader: pointFragment, ...additive({ depthTest }) });

/**
 * new BrainScene(canvas, { fetchBuffer, onPick, onHover, onStatus })
 *   fetchBuffer(name) → Promise<ArrayBuffer>：皮层文件（lh.bin、rh.bin、lh.hologram.bin、rh.hologram.bin），由页面带令牌去取
 *   setGraph({ nodes, links, now, regions, types, emotions, recent })：nodes / links 是数据层挑好的（links 里 s、t 是下标）
 *   setActivity({ 区: { level } })、setColorBy('type' | 'emotion')、select(下标 | -1)、setBloom(bool)
 */
export class BrainScene {
  constructor(canvas, { fetchBuffer, onPick, onHover, onStatus } = {}) {
    this.canvas = canvas; this.fetchBuffer = fetchBuffer; this.onPick = onPick; this.onHover = onHover; this.onStatus = onStatus;
    this.mobile = isMobile(); this.time = 0; this.dead = false; this.selected = -1; this.hover = -1; this.colorBy = 'type';
    this.hemis = []; this.patched = null; this.nodes = []; this.links = []; this.xyz = new Float32Array(0); this.fps = 0;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    this.dpr = Math.min(globalThis.devicePixelRatio || 1, this.mobile ? 1.25 : 1.5); // 分辨率倍率封顶 1.5（手机 1.25）
    this.renderer.setPixelRatio(this.dpr); this.renderer.setClearColor('#020810');
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.15;
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color('#010810');
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 70);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.09, enablePan: false, rotateSpeed: 0.6, zoomSpeed: 0.75, minDistance: 4.5, maxDistance: 19 });
    // 皮层是 RAS（z 向上、y 向前）：转成 Three 的 y 向上，前额朝 -z
    this.brain = new THREE.Group(); this.brain.rotation.x = -Math.PI / 2; this.scene.add(this.brain);
    this.live = new THREE.Group(); this.brain.add(this.live);
    this.stage = new THREE.Group(); this.scene.add(this.stage); this.rings = [];
    this.makeStage();
    this.bloomOn = !this.mobile; // 手机上关泛光
    this.composer = new EffectComposer(this.renderer); this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(640, 360), 0.62, 0.45, 0.5); this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
    this.bloom.enabled = this.bloomOn;
    this.cortexUniforms = [];
    this.fiberMaterials = [];
    this.regAct = new Float32Array(MAX_REGIONS);
    this.resize = () => {
      const r = canvas.getBoundingClientRect(); if (!r.width || !r.height) return;
      this.width = r.width; this.height = r.height; this.camera.aspect = r.width / r.height; this.camera.updateProjectionMatrix();
      this.renderer.setSize(r.width, r.height, false); this.composer.setSize(r.width, r.height);
      if (!this.started) { this.reset(); this.started = true; }
    };
    this.observer = new ResizeObserver(this.resize); this.observer.observe(canvas); this.resize();
    this.bindPointer();
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); onStatus?.({ state: 'error', message: '三维画面断了，刷新一下页面。' }); });
    // 切到后台停画：不只是跳帧，连 requestAnimationFrame 都不排
    this.onVisible = () => { if (document.visibilityState === 'visible') this.start(); else this.stop(); };
    document.addEventListener('visibilitychange', this.onVisible);
    this.frames = 0; this.fpsFrom = 0; this.last = 0;
    this.tick = (now) => {
      if (this.dead || document.visibilityState !== 'visible') { this.raf = 0; return; }
      this.raf = requestAnimationFrame(this.tick);
      // 限帧：电脑 200（2026-11-10 老大的屏是 200Hz，要跟满）、手机 30。按「该画的时刻」往前推，不按上一帧，帧间隔才稳
      const step = 1000 / (this.mobile ? 30 : 200);
      if (this.last && now - this.last < step - 1.5) return;
      const dt = Math.min(0.06, (now - (this.last || now)) / 1000);
      this.last = this.last && now - this.last < step * 2 ? this.last + step : now; this.time += dt;
      this.frames += 1; if (now - this.fpsFrom >= 1000) { this.fps = Math.round(this.frames * 1000 / (now - this.fpsFrom || 1)); this.frames = 0; this.fpsFrom = now; }
      this.controls.update(dt); this.animate();
      this.composer.render(dt); // 不开泛光也走这条：OutputPass 管色调映射和 sRGB，直接 renderer.render 会偏暗
    };
    this.loadCortex().catch((e) => { if (!this.dead) onStatus?.({ state: 'error', message: e?.message || '皮层网格加载失败' }); });
    this.start();
  }

  start() { if (!this.raf && !this.dead && document.visibilityState === 'visible') { this.last = 0; this.fpsFrom = performance.now(); this.frames = 0; this.raf = requestAnimationFrame(this.tick); } }
  stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }

  reset() {
    const compact = this.width <= 760 || this.width < this.height * 0.8;
    // 从左前方斜着看：左半球外侧（语言区）和前额都看得到
    this.camera.position.set(compact ? -11 : -7.6, compact ? 2.6 : 2.2, compact ? -9 : -5.8);
    this.controls.target.set(0, 0, 0); this.controls.update();
  }

  async loadCortex() {
    this.onStatus?.({ state: 'loading', message: '正在取皮层网格（约 15MB）…' });
    const bufs = await Promise.all(['lh.bin', 'rh.bin'].map((f) => this.fetchBuffer(f)));
    if (this.dead) return;
    bufs.forEach((buffer, i) => {
      const dv = new DataView(buffer), count = dv.getUint32(0, true), tris = dv.getUint32(4, true);
      const positions = new Float32Array(buffer, 8, count * 3), indices = new Uint32Array(buffer, 8 + count * 12, tris * 3);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3)); geometry.setIndex(new THREE.BufferAttribute(indices, 1)); geometry.computeVertexNormals();
      this.hemis.push({ side: i === 0 ? -1 : 1, positions, normals: geometry.attributes.normal.array, geometry });
      // 一张网格同时写深度（挡住背面的点）和画边缘光
      const aura = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ vertexShader: auraVertex, fragmentShader: auraFragment, uniforms: { uColor: { value: (i === 0 ? GOLD : VIOLET).clone() } },
        transparent: true, depthWrite: true, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
      aura.renderOrder = -2; this.brain.add(aura);
    });
    this.onStatus?.({ state: 'loading', message: '正在铺光纤…' });
    const fibers = await Promise.all(['lh.hologram.bin', 'rh.hologram.bin'].map((f) => this.fetchBuffer(f)));
    if (this.dead) return;
    fibers.forEach((buffer, i) => {
      const count = new DataView(buffer).getUint32(0, true), g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buffer, 4, count * 3), 3));
      g.setAttribute('aAlong', new THREE.BufferAttribute(new Float32Array(buffer, 4 + count * 12, count), 1));
      g.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(buffer, 4 + count * 16, count), 1));
      if (this.mobile) g.setDrawRange(0, Math.floor(count / 4) * 2); // 手机少画一半光纤
      const m = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uPower: { value: 1 }, uColor: { value: (i === 0 ? GOLD : VIOLET).clone().multiplyScalar(1.7) } }, vertexShader: fiberVertex, fragmentShader: fiberFragment, ...additive({ depthTest: false }) });
      const lines = new THREE.LineSegments(g, m); lines.renderOrder = 2; this.brain.add(lines); this.fiberMaterials.push(m);
    });
    this.cortexReady = true;
    if (this.pending) this.setGraph(this.pending);
    this.onStatus?.({ state: 'ready', message: '' });
  }

  /** 皮层粒子：每隔 3 个顶点一颗，带着它属于哪个脑区，亮度由 setActivity 给。分片跟着点数变，所以图来了才建。 */
  buildCortexCloud(counts, regionColors) {
    if (this.cloud) for (const c of this.cloud) { c.parent?.remove(c); c.geometry.dispose(); c.material.dispose(); }
    this.patched = buildPatches(this.hemis, counts);
    const regColor = Array.from({ length: MAX_REGIONS }, (_, i) => new THREE.Color(...hexRgb(regionColors[REGION_IDS[i]] || '#8899aa')).multiplyScalar(1.4));
    this.cortexUniforms = [];
    this.cloud = this.hemis.map((h, hi) => {
      const stride = 3, n = Math.ceil(h.positions.length / 3 / stride), p = new Float32Array(n * 3), seeds = new Float32Array(n);
      for (let i = 0, j = 0; j < n; i += stride, j++) {
        for (let k = 0; k < 3; k++) p[j * 3 + k] = h.positions[i * 3 + k] + h.normals[i * 3 + k] * 0.008;
        seeds[j] = hash01(`${hi}:${i}`);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
      g.setAttribute('aRegion', new THREE.BufferAttribute(cloudRegions(this.patched[hi].regionOf, stride), 1));
      const uniforms = { uDpr: { value: this.dpr }, uTime: { value: 0 }, uBase: { value: (hi === 0 ? GOLD : VIOLET).clone().multiplyScalar(0.85) }, uRegColor: { value: regColor }, uRegAct: { value: this.regAct } };
      this.cortexUniforms.push(uniforms);
      const pts = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms, vertexShader: cortexVertex, fragmentShader: pointFragment, ...additive({ depthTest: true }) }));
      this.brain.add(pts); return pts;
    });
  }

  setGraph(graph) {
    this.pending = graph; if (!this.cortexReady) return;
    this.clearGroup(this.live);
    const counts = {}; for (const n of graph.nodes) counts[n.region] = (counts[n.region] || 0) + 1;
    const regionColors = Object.fromEntries((graph.regions || []).map((r) => [r.id, r.color]));
    this.typeColors = Object.fromEntries((graph.types || []).map((t) => [t.id, hexRgb(t.color)]));
    this.emotionColors = Object.fromEntries((graph.emotions || []).map((t) => [t.id, hexRgb(t.color)]));
    this.buildCortexCloud(counts, regionColors);
    this.nodes = graph.nodes; this.links = graph.links; this.now = graph.now;
    const placed = placeNodes(graph.nodes, this.hemis, this.patched); this.xyz = placed.xyz; this.placedAt = placed.at;
    // 记忆点：全部放进一个 Points 缓冲，一次画完
    const N = graph.nodes.length, colors = new Float32Array(N * 3), sizes = new Float32Array(N), alphas = new Float32Array(N), flashes = new Float32Array(N);
    const dense = Object.fromEntries(Object.entries(counts).map(([r, c]) => [r, densityScale(c)]));
    graph.nodes.forEach((n, i) => { const look = nodeLook(n, graph.now); sizes[i] = look.size; alphas[i] = look.alpha * (dense[n.region] ?? 1); flashes[i] = n.recentlyRecalled || graph.recent?.has(String(n.id)) ? 0.01 + hash01(n.id) : 0; });
    this.baseSize = sizes.slice(); this.baseAlpha = alphas.slice();
    this.nodeGeometry = pointsGeometry(this.xyz, colors, sizes, alphas, flashes);
    this.nodeMaterial = pointsMaterial(this.dpr); this.nodePoints = new THREE.Points(this.nodeGeometry, this.nodeMaterial); this.nodePoints.renderOrder = 5; this.live.add(this.nodePoints);
    // 线：数据层挑好的最强几条，弯一点（往两头法线的方向鼓）
    const scales = linkScales(graph.links, graph.nodes);
    const drawn = graph.links.map((l, i) => ({ l, k: scales[i], c: this.curveOf(l.s, l.t) })).filter((d) => d.c);
    this.curves = drawn.map((d) => d.c); this.curveLinks = drawn.map((d) => d.l);
    const SEG = 8, pos = new Float32Array(drawn.length * SEG * 6), col = new Float32Array(pos.length);
    drawn.forEach(({ l, k, c }, ci) => {
      const tint = l.type === 'recall' ? CYAN.clone().multiplyScalar(k) : this.colorOf(l.s, 0.55 * k);
      for (let k = 0; k < SEG; k++) for (const [o, u] of [[0, k / SEG], [3, (k + 1) / SEG]]) {
        const q = c.getPoint(u), at = (ci * SEG + k) * 6 + o;
        pos[at] = q.x; pos[at + 1] = q.y; pos[at + 2] = q.z; col[at] = tint.r; col[at + 1] = tint.g; col[at + 2] = tint.b;
      }
    });
    const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); eg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.edgeLines = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ vertexColors: true, ...additive({ opacity: 0.09, depthTest: false }) })); this.live.add(this.edgeLines);
    // 选中点的线另画一组（从全部线里找，不只最强那几条）
    this.focusLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: new THREE.Color('#a9eaff').multiplyScalar(1.6), ...additive({ opacity: 0.7, depthTest: false }) })); this.live.add(this.focusLines);
    // 沿「想起」那几条线跑的小光点：想起一件事，那条线闪一下
    const recallCurves = this.curves.filter((_, i) => this.curveLinks[i].type === 'recall');
    this.pulseCurves = recallCurves.length ? recallCurves : this.curves.slice(0, 40);
    const P = this.mobile ? 24 : 60;
    this.pulseGeometry = pointsGeometry(new Float32Array(P * 3), Array(P).fill([0.3, 1, 1.5]).flat(), Array(P).fill(4), Array(P).fill(0), null);
    this.live.add(new THREE.Points(this.pulseGeometry, pointsMaterial(this.dpr, false)));
    this.highlight = new THREE.Points(pointsGeometry(new Float32Array(3), [0.2, 1, 1.6], [26], [0], [0]), pointsMaterial(this.dpr, false)); this.live.add(this.highlight);
    if (this.selected >= N) this.selected = -1;
    this.lit = null; this.litPoints = null; this.litPairs = []; // 下标换了，旧的亮点作废（live 整组刚清过）；main.js 会按新的点重新找
    this.select(this.selected);
  }

  setAllLinks(all) { this.allLinks = all; }

  curveOf(s, t) {
    if (!this.placedAt[s] || !this.placedAt[t]) return null;
    const a = new THREE.Vector3().fromArray(this.xyz, s * 3), b = new THREE.Vector3().fromArray(this.xyz, t * 3);
    const mid = a.clone().add(b).multiplyScalar(0.5), out = mid.clone().normalize();
    mid.addScaledVector(out, 0.25 + a.distanceTo(b) * 0.18);
    return new THREE.QuadraticBezierCurve3(a, mid, b);
  }

  colorOf(i, scale = 1) {
    const n = this.nodes[i], table = this.colorBy === 'emotion' ? this.emotionColors : this.typeColors;
    if (this.colorBy === 'strength') { const v = strengthRgb(n.strength); return new THREE.Color(v[0] * scale, v[1] * scale, v[2] * scale); }
    const rgb = (this.colorBy === 'emotion' ? (n.emotion && table[n.emotion]) : table[n.type]) || (this.colorBy === 'emotion' ? [0.42, 0.48, 0.56] : [0.57, 0.79, 1]);
    return new THREE.Color(rgb[0] * scale, rgb[1] * scale, rgb[2] * scale);
  }

  /**
   * 一条信念亮起来的点：lit 是 Map(下标 → 'support' | 'against' | 'support-link' | 'against-link')，pairs 是真连着的线 [[经历, 出处]…]；null 取消。
   * 别的点压暗，经历（金色撑、红色反）大，它的出处小一点。亮点另画一层、不做深度测试：记忆常挂在脑子背面或里面，被皮层挡住就等于没亮。
   */
  setLit(lit, pairs = []) { this.lit = lit && lit.size ? lit : null; this.litPairs = this.lit ? pairs : []; if (this.nodeGeometry) { this.paintNodes(); this.paintLit(); } }

  paintLit() {
    if (this.litPoints) { this.live.remove(this.litPoints); this.litPoints.geometry.dispose(); this.litPoints.material.dispose(); this.litPoints = null; }
    const on = this.lit ? [...this.lit].filter(([i]) => this.placedAt[i]) : [];
    if (!on.length) return;
    const tint = (side) => { const c = side.startsWith('against') ? LIT_AGAINST : LIT_SUPPORT, k = side.endsWith('-link') ? 0.65 : 1; return [c.r * k, c.g * k, c.b * k]; };
    const pos = on.flatMap(([i]) => [this.xyz[i * 3], this.xyz[i * 3 + 1], this.xyz[i * 3 + 2]]);
    this.litPoints = new THREE.Points(pointsGeometry(pos, on.flatMap(([, s]) => tint(s)), on.map(([, s]) => (s.endsWith('-link') ? 14 : 30)), on.map(() => 1), on.map(() => 0)), pointsMaterial(this.dpr, false));
    this.litPoints.renderOrder = 20; this.live.add(this.litPoints);
  }

  paintNodes() {
    if (!this.nodeGeometry) return;
    const c = this.nodeGeometry.attributes.aColor.array, a = this.nodeGeometry.attributes.aAlpha.array, s = this.nodeGeometry.attributes.aSize.array;
    const focus = this.selected, near = new Set();
    if (focus >= 0) for (const l of this.allLinks || this.links) { if (l.s === focus) near.add(l.t); if (l.t === focus) near.add(l.s); }
    const lit = this.lit;
    this.nodes.forEach((_, i) => {
      const side = lit?.get(i);
      const col = side ? (side.startsWith('against') ? LIT_AGAINST : LIT_SUPPORT) : this.colorOf(i, 1.8);
      c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
      const dim = !side && ((focus >= 0 && i !== focus && !near.has(i)) || (lit && i !== focus));
      a[i] = side ? 1 : dim ? this.baseAlpha[i] * (lit ? 0.1 : 0.18) : this.baseAlpha[i];
      s[i] = i === focus ? 22 : side ? (side.endsWith('-link') ? 12 : 20) : near.has(i) ? this.baseSize[i] * 1.6 : this.baseSize[i];
    });
    for (const k of ['aColor', 'aAlpha', 'aSize']) this.nodeGeometry.attributes[k].needsUpdate = true;
    // 选中点的线
    const pos = [];
    if (focus >= 0) for (const l of this.allLinks || this.links) {
      if (l.s !== focus && l.t !== focus) continue;
      const cv = this.curveOf(l.s, l.t); if (!cv) continue;
      for (let k = 0; k < 10; k++) { const p = cv.getPoint(k / 10), q = cv.getPoint((k + 1) / 10); pos.push(p.x, p.y, p.z, q.x, q.y, q.z); }
    }
    for (const [e, t] of this.litPairs || []) { // 信念亮起来时：经历到它出处的真连线
      const cv = this.curveOf(e, t); if (!cv) continue;
      for (let k = 0; k < 10; k++) { const p = cv.getPoint(k / 10), q = cv.getPoint((k + 1) / 10); pos.push(p.x, p.y, p.z, q.x, q.y, q.z); }
    }
    this.focusLines.geometry.dispose();
    this.focusLines.geometry = new THREE.BufferGeometry(); this.focusLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.edgeLines.material.opacity = focus >= 0 || lit ? 0.03 : 0.09;
    const h = this.highlight.geometry.attributes;
    h.aAlpha.array[0] = focus >= 0 ? 1 : 0; h.aAlpha.needsUpdate = true;
    if (focus >= 0) { h.position.array.set(this.xyz.subarray(focus * 3, focus * 3 + 3)); h.position.needsUpdate = true; this.highlight.geometry.computeBoundingSphere(); }
  }

  select(i) { this.selected = Number.isInteger(i) && i >= 0 && i < this.nodes.length ? i : -1; if (this.nodeGeometry) this.paintNodes(); }
  setColorBy(by) { this.colorBy = by === 'emotion' || by === 'strength' ? by : 'type'; this.paintNodes(); }
  setBloom(on) { this.bloomOn = Boolean(on); this.bloom.enabled = this.bloomOn; }
  setActivity(act) { REGION_IDS.forEach((rid, i) => { this.regAct[i] = Math.max(0, Math.min(1, act?.[rid]?.level || 0)); }); }

  animate() {
    const t = this.time;
    this.brain.rotation.z = Math.sin(t * 0.13) * 0.12; // 轻轻转（brain 已经绕 x 转过，这里的 z 是竖直轴）
    this.rings.forEach((r, i) => { r.rotation.y = t * (i === 0 ? 0.04 : -0.055); });
    for (const m of this.fiberMaterials) m.uniforms.uTime.value = t;
    for (const u of this.cortexUniforms) u.uTime.value = t;
    if (this.nodeMaterial) this.nodeMaterial.uniforms.uTime.value = t;
    if (this.pulseGeometry && this.pulseCurves?.length) {
      const p = this.pulseGeometry.attributes.position.array, a = this.pulseGeometry.attributes.aAlpha.array, n = a.length;
      for (let i = 0; i < n; i++) {
        const c = this.pulseCurves[(i * 7) % this.pulseCurves.length], u = (t * (0.08 + (i % 5) * 0.01) + i * 0.271) % 1, q = c.getPoint(u);
        p[i * 3] = q.x; p[i * 3 + 1] = q.y; p[i * 3 + 2] = q.z; a[i] = 0.7 * Math.sin(u * Math.PI);
      }
      this.pulseGeometry.attributes.position.needsUpdate = true; this.pulseGeometry.attributes.aAlpha.needsUpdate = true; this.pulseGeometry.computeBoundingSphere();
    }
  }

  /** 屏幕上离指针最近的那个点（只算朝着镜头这一面的），没有就 -1。 */
  pick(ev) {
    if (!this.nodes.length) return -1;
    const box = this.canvas.getBoundingClientRect(), x = ev.clientX - box.left, y = ev.clientY - box.top;
    this.brain.updateMatrixWorld();
    const m = this.brain.matrixWorld, v = new THREE.Vector3(), cam = this.camera.position;
    let best = -1, dist = this.mobile ? 900 : 400; // 像素²：电脑 20 像素以内、手机 30 像素以内算点中
    for (let i = 0; i < this.nodes.length; i++) {
      if (!this.placedAt[i]) continue;
      v.fromArray(this.xyz, i * 3).applyMatrix4(m);
      const facing = v.clone().normalize().dot(cam.clone().normalize()); if (facing < -0.2) continue;
      v.project(this.camera);
      const d = ((v.x + 1) * this.width / 2 - x) ** 2 + ((1 - v.y) * this.height / 2 - y) ** 2;
      if (d < dist) { best = i; dist = d; }
    }
    return best;
  }

  bindPointer() {
    let down = null, lastMove = 0;
    this.canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) { const i = this.pick(e); this.select(i); this.onPick?.(i); }
      down = null;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (down || e.pointerType === 'touch') return;
      const now = performance.now(); if (now - lastMove < 50) return; lastMove = now;
      const i = this.pick(e); this.canvas.style.cursor = i >= 0 ? 'pointer' : 'grab'; this.onHover?.(i, e);
    });
    this.canvas.addEventListener('pointerleave', () => this.onHover?.(-1));
  }

  makeStage() {
    const lineMat = (color, opacity) => new THREE.LineBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.8), ...additive({ opacity }) });
    const ring = (radius, y, color, opacity, tilt = 0) => {
      const p = []; for (let i = 0; i <= 192; i++) { const a = i / 192 * Math.PI * 2; p.push(Math.cos(a) * radius, y + Math.sin(a) * radius * Math.sin(tilt), Math.sin(a) * radius * Math.cos(tilt)); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); this.stage.add(new THREE.Line(g, lineMat(color, opacity)));
    };
    for (const r of [0.72, 0.84, 1.19, 1.25, 1.53, 1.64, 2.36, 2.73, 3.12]) ring(r, -1.75, CYAN, r < 1.7 ? 0.55 : 0.22);
    ring(2.55, -0.05, CYAN, 0.2); ring(2.85, -0.03, GOLD, 0.2); ring(2.65, 0, CYAN, 0.1, 0.85); ring(2.65, 0, CYAN, 0.1, -0.85);
    for (let layer = 0; layer < 2; layer++) {
      const group = new THREE.Group(), y = layer === 0 ? -1.72 : 1.95, r = layer === 0 ? 1.48 : 1.85;
      group.position.y = y; if (layer === 1) group.rotation.x = -0.18;
      const pos = [];
      for (let k = 0; k < 70; k++) { const a0 = k / 70 * Math.PI * 2, a1 = a0 + 0.028; pos.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      group.add(new THREE.LineSegments(g, lineMat(CYAN, 0.7))); this.stage.add(group); this.rings.push(group);
    }
    const S = this.mobile ? 260 : 650, stars = new Float32Array(S * 3), sc = [], ss = [], sa = [];
    for (let i = 0; i < S; i++) { stars.set([(hash01(`sx${i}`) - 0.5) * 26, (hash01(`sy${i}`) - 0.5) * 18, (hash01(`sz${i}`) - 0.5) * 26], i * 3); sc.push(0.12, 0.45, 0.7); ss.push(0.8 + hash01(`ss${i}`) * 1.4); sa.push(0.16 + hash01(`sa${i}`) * 0.4); }
    const dust = new THREE.Points(pointsGeometry(stars, sc, ss, sa), pointsMaterial(this.dpr, false));
    dust.frustumCulled = false; this.stage.add(dust);
  }

  clearGroup(group) {
    for (const child of [...group.children]) { child.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); group.remove(child); }
  }

  dispose() {
    this.dead = true; this.stop(); this.observer.disconnect(); this.controls.dispose();
    document.removeEventListener('visibilitychange', this.onVisible);
    this.clearGroup(this.scene); this.composer.dispose(); this.renderer.dispose();
  }
}

