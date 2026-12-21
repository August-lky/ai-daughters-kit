// 3D 家：总装。渲染器、镜头、光、循环；数据 30 秒刷一次（/api/daughters/home）；页面切到后台就停画、停刷。
// 性能（方案第 4 节）：分辨率倍率最高 2；一盏会投影的太阳或月光；重复的东西实例化、不动的合成一块；右下角实时显示帧率和绘制次数。
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LAYOUT, BASE_Y, weatherFlags, activeEvents, seaLevel, soundscape, listenerPlace, dirOf, reclineOf } from './logic.js';
import { floorAtY } from './walk.js';
import { groundY } from './terrain.js';
import { createSound } from './sound.js';
import { towerTop } from './scene-parts.js';
import { createSky } from './sky3d.js';
import { createSea } from './sea.js';
import { createLighthouse } from './lighthouse.js';
import { createLand } from './land.js';
import { createSeaLife } from './sealife.js';
import { createPeople, NAMES, RESIDENTS } from './people.js';
import { segment, banner, renderInfo, createTags, createPopup, createRoomTags, renderRoom, createBubbles } from './ui.js';
import { bubbleOf } from './acting.js'; // 12-19 聊天气泡
import { createRooms } from './rooms3d.js';
import { ROOMS, FLOOR_NAMES, roomAt, PANORAMA } from './interior.js';
import { attachKeys, attachStick, moveDelta, stickMove } from './keys.js';
import { createPanels } from './panels.js';
import { createWatch } from './watch.js';
import { createFishWindow } from './fishwindow.js';
import { LEVELS, createGovernor } from './quality.js';
import { createLife } from './life3d.js';
import { createLift } from './lift3d.js';

const qs = new URLSearchParams(location.search);
let token = '';

try { token = localStorage.getItem('consoleToken') || ''; } catch { /* 没存储 */ }

const headers = () => (token ? { 'x-console-token': token } : {});

// ── 渲染器、场景、镜头 ──
const view = document.querySelector('#view');
const phone = matchMedia('(pointer: coarse)').matches || innerWidth < 700; // 手机：抗锯齿关掉，画质从中档起（见 quality.js）
const renderer = new THREE.WebGLRenderer({ antialias: !phone, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.info.autoReset = false;
renderer.localClippingEnabled = true; // 剖开看屋里：揭顶靠裁剪面
view.append(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2('#bcd8ef', 0.0009);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.3, 5000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 2.5; controls.maxDistance = 260;
controls.maxPolarAngle = Math.PI * 0.495;
const VIEWS = {
  tower: { pos: [-44, 22, 68], target: [4, 10.5, -3], label: '灯塔' },
  sea: { pos: [-10, 30, -42], target: [20, 4, 120], label: '门前的海' },
  road: { pos: [-48, 16, 56], target: [-14, 1, 26], label: '码头和路' },
  east: { pos: [-40, 105, 165], target: [66, 2, 6], label: '全岛' },
  lamp: { pos: [-10.4, LAYOUT.floors[4] + 4.5, 15.6], target: [0, LAYOUT.floors[4] + 1.8, 0], label: '灯室' },
  sky: { pos: [10, 4.1, 21], target: [9.8, 4.4, 21.2], label: '看天' }, // 站在门前抬头，太阳、月亮、星星在这儿看
  watch: { label: '守灯' } // 站在外廊上往外看，见 watch.js
};
const camSeg = document.querySelector('#camSeg'), floorSeg = document.querySelector('#floorSeg');
const viewItems = Object.entries(VIEWS).map(([k, v]) => [k, v.label]);
let watch = null; // 下面建好才有
// 2026-11-10 老大：走进屋里一转视角就飞到外面去了——轨道镜头是绕着远处那个点转的。人在屋里（或者「看天」）时改成原地转头。
const free = { on: false, forced: false };
const camDir = new THREE.Vector3();
function setFreeLook(on) {
  if (free.on === on) return;

  free.on = on;
  camDir.subVectors(controls.target, camera.position).normalize();

  if (!on && camDir.y > 0) { camDir.y = 0; camDir.normalize(); } // 出来时别还仰着头，不然又被地面限制扳回去

  controls.minDistance = on ? 0.05 : 2.5;
  controls.enableZoom = !on;
  controls.target.copy(camera.position).addScaledVector(camDir, on ? 0.4 : 14);

  if (on) controls.maxPolarAngle = Math.PI * 0.97;
}

/** 镜头是不是在屋子里面。剖开看某层时，只算这一层一人高以内（高处往下看的时候还是绕着转）。 */
function cameraIndoors() {
  const p = camera.position, {open} = rooms.state;

  if (p.y > LAYOUT.floors[4] + 3.4) return false;

  const f = floorAtY(p.y);

  return (open == null || f === open) && Boolean(roomAt(f, p.x, p.z));
}

/** 每帧：进出屋子切换转法；在外面时，镜头不钻到地下的前提下尽量能抬头。 */
function syncCamera() {
  land.group.visible = !(camera.position.y < LAYOUT.floors[0] + 4.7 && Math.hypot(camera.position.x, camera.position.z) < 7); // 人在看鱼间里时，岛和礁石收起来，窗外只有海

  if (!free.forced) setFreeLook(cameraIndoors());

  // 看鱼间封好了：人只能在屋里走，走不出墙、穿不过顶
  if (rooms.state.open === 0) {
    const p = camera.position, r = Math.hypot(p.x, p.z), max = PANORAMA.r - 0.45, k = r > max ? max / r : 1, y = Math.max(LAYOUT.floors[0] + 0.5, Math.min(LAYOUT.floors[0] + 4.3, p.y));
    const d = new THREE.Vector3(p.x * (k - 1), y - p.y, p.z * (k - 1));

    p.add(d);
    controls.target.add(d);
  }

  if (free.on) return;

  const p = camera.position, d = p.distanceTo(controls.target) || 1, floor = Math.max(groundY(p.x, p.z), 0) + 1.2;

  controls.maxPolarAngle = Math.max(Math.PI * 0.495, Math.min(Math.PI * 0.8, Math.acos(Math.max(-1, Math.min(1, (floor - controls.target.y) / d)))));
}

function goView(k) {
  stopFollow(); // 换视角：不跟了

  if (rooms.state.open === 0) { openFloor('out'); segment(floorSeg, floorItems, 'out', openFloor); } // 看鱼间是封闭的，切到外面的视角先出来

  free.forced = false;
  setFreeLook(false);

  if (k === 'watch') { if (rooms.state.open != null) { openFloor('out'); segment(floorSeg, floorItems, 'out', openFloor); }

 controls.enabled = false; watch.enter();

 return; }

  watch?.exit();
  controls.enabled = true;
  const v = VIEWS[k];

  if (k === 'sky') {
    if (rooms.state.open != null) { openFloor('out'); segment(floorSeg, floorItems, 'out', openFloor); }

    const s = snap?.sky || {}, sunUp = Number(s.sun?.alt) > 0;
    const [az, alt] = s.moon?.visible ? [s.moon.az, s.moon.alt] : sunUp ? [s.sun.az, s.sun.alt] : [180, 55]; // 月亮在就看月亮，白天看太阳，夜里没月亮就看南边的星
    const aim = dirOf(az, Math.max(10, alt));

    camera.position.set(...v.pos);
    controls.target.set(...v.pos.map((x, i) => x + aim[i] * 0.4));
    free.forced = true;
    free.on = false;
    setFreeLook(true);
    controls.target.set(...v.pos.map((x, i) => x + aim[i] * 0.4));
    controls.update();

    return;
  }

  camera.position.set(...v.pos); controls.target.set(...v.target); controls.update();
}

const startView = qs.get('view') && VIEWS[qs.get('view')] ? qs.get('view') : 'tower';
segment(camSeg, viewItems, startView, goView);
{ const v = VIEWS[startView === 'watch' ? 'tower' : startView]; camera.position.set(...v.pos); controls.target.set(...v.target); controls.update(); }

// ── 光 ──
const hemi = new THREE.HemisphereLight('#ffffff', '#5a6470', 1.2);
scene.add(hemi);
const sunLight = new THREE.DirectionalLight('#ffffff', 2);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
Object.assign(sunLight.shadow.camera, { left: -125, right: 125, top: 125, bottom: -125, near: 1, far: 500 });
sunLight.shadow.bias = -0.0005;
sunLight.target.position.set(12, 4, 12);
scene.add(sunLight, sunLight.target);

// ── 画质档位：手机从中档起，掉帧就往下降（quality.js）；没影子的档不投影 ──
let shadowsOn = true;
const governor = createGovernor({
  phone,
  apply(level) {
    const q = LEVELS[level];
    renderer.setPixelRatio(Math.min(q.ratio, devicePixelRatio || 1));
    renderer.setSize(innerWidth, innerHeight);
    shadowsOn = q.shadow > 0;

    if (shadowsOn && sunLight.shadow.mapSize.x !== q.shadow) { sunLight.shadow.mapSize.set(q.shadow, q.shadow); sunLight.shadow.map?.dispose(); sunLight.shadow.map = null; }

    sunLight.castShadow = shadowsOn && sunLight.intensity > 0.1;
  },
  onTooSlow() { banner('这台设备带 3D 有点吃力，可以去「2D 的家」看，内容是一样的。'); }
});

// ── 各块 ──
if (innerWidth < 700) document.querySelector('#info').classList.add('small'); // 手机上信息卡先收起来

const sky = createSky(scene);
const sea = createSea(scene);
const lighthouse = createLighthouse(scene);
const land = createLand(scene);
const life = createSeaLife(scene);
// 家的声音：默认关，点了才响（浏览器也要求先点一下）；开过的下次在页面上点一下就接着响
const sound = createSound();
const soundBtn = document.querySelector('#soundBtn');
const soundPref = { get() { try { return localStorage.getItem('home3d-sound') === 'on'; } catch { return false; } }, set(on) { try { localStorage.setItem('home3d-sound', on ? 'on' : 'off'); } catch { /* 存不了就只管这一次 */ } } };
const showSound = () => { soundBtn.textContent = `声音：${sound.on ? '开' : '关'}`; soundBtn.setAttribute('aria-pressed', String(sound.on)); };

soundBtn.addEventListener('click', async () => { await (sound.on ? sound.disable() : sound.enable()); soundPref.set(sound.on); showSound(); });

if (soundPref.get()) addEventListener('pointerdown', (e) => { if (e.target !== soundBtn && !sound.on) sound.enable().then(showSound); }, { once: true });

let ownerHome = null;
function syncSound() {
  if (!snap) return;

  const place = listenerPlace({ open: rooms.state.open, watching: Boolean(watch?.on), x: controls.target.x, z: controls.target.z });

  sound.update(soundscape({ active, weather: snap.weather, tide: snap.tide, fed: Boolean(snap.outdoor?.fed), now: snap.now + (Date.now() - fetchedAt), real: realNow(), place }));
  const home = Boolean(snap.where?.owner?.room);

  if (ownerHome != null && home !== ownerHome) sound.door(); // 老爹真回家或出门了才响门

  ownerHome = home;
}

let snap = null, fetchedAt = 0, active = [];
// 12-16 老大：3D 页上三间卧室按名字叫（她们自己嘴里还是姐姐屋、妹妹的屋、三妹的屋，不动 src/home.js）
const ROOM_LABEL = Object.freeze({ sisterRoom: '克劳德的屋', fishRoom: '小鲸鱼的屋', sanmeiRoom: '白珑的屋' });
const roomName = (id) => ROOM_LABEL[id] || snap?.house?.rooms?.[id]?.name || id;
const whereText = (who) => { const w = snap?.where?.[who];

 return w?.room ? `${roomName(w.room)} · ${w.pose || w.text || ''}` : ''; };

const popup = createPopup(async (who, kind) => {
  const r = await fetch(`/api/daughters/persona-image?who=${who}&kind=${kind}`, { headers: headers() });

  if (!r.ok) throw new Error(r.status === 404 ? '这张图还没接上（桥接重启后才有）' : `HTTP ${r.status}`);

  return URL.createObjectURL(await r.blob());
}, {
  // 2026-11-10 老大：点她就能互动：这会儿能做的在前，睡着有盖毯子掖被子，平常的摸头抱抱都在
  actsOf(who) {
    const w = snap?.where?.[who], to = (kind) => ({ action: 'touch', to: who, kind }), list = (w?.acts || []).map(([kind, t]) => [to(kind), t]);

    if (w?.doing === 'sleep') list.push([to('blanket'), '盖条毯子'], [to('tuck'), '掖掖被子']);

    for (const [kind, t] of [['pat_head', '摸摸头'], ['hug', '抱一下'], ['hold_hand', '牵手'], ['kiss_forehead', '亲亲额头'], ['lean', '靠着坐会儿']]) list.push([to(kind), t]);

    if (who === 'fish' || who === 'sanmei') list.push([to('ruarua_tail'), 'ruarua 尾巴']);
    if (who === 'sanmei') list.push([to('ruarua_wings'), 'ruarua 翅膀']); // 12-16 白珑有翅膀

    return list;
  },
  async doAct(body) {
    const res = await fetch('/api/daughters/home-act', { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, confirm: true }) }), j = await res.json();

    load();

    return j.text || j.error || (j.ok ? '好了' : '没做成');
  }
});
// 立牌图也带不了令牌头：跟模块一样拼 ?token=（只在本机控制台用）
// 2026-12-19 直通电梯会动（lift3d.js）：轿厢上下、每站对开门；走路的人到电梯门口问它能不能走
const liftFx = createLift(scene);
const people = createPeople(scene, { lift: liftFx, onPick: (who) => (who === 'owner' ? openPanel({ panel: 'owner' }) : popup.open(who, whereText(who))), // 11-22 点老爹的立牌打开「老爹在家」
  tokenQuery: token ? `?token=${encodeURIComponent(token)}` : '', figure: qs.get('figure') === 'chibi' ? 'chibi' : 'standee' });
// 2026-12-16 老大：点名字不再弹人设图，切到她那层、镜头跟着她看她在干嘛；再点一次名字退出跟随。点她本人（3D 里的小人）还是弹卡，摸头抱抱在那儿
const tags = createTags((who) => (who === 'owner' ? openPanel({ panel: 'owner' }) : toggleFollow(who)));
const bubbles = createBubbles();
const bubbleSeen = {}; // 每人最后那句页面头一回看到是什么时候（真实时间）：打字从那会儿开始打
let bubbleT = 0;
/** 一秒五回：照她最后一句和在不在聊，改气泡里的字（字没变 ui 那边不动 DOM）。 */
/** 她最后那句页面头一回看到的时候（换了一句才重记）。 */
function seenAtOf(who, said, now) {
  const at = Number(said?.at) || 0;

  if (!at) return 0;
  if (bubbleSeen[who]?.at !== at) bubbleSeen[who] = { at, seen: now };

  return bubbleSeen[who].seen;
}
function syncBubbles() {
  const now = realNow();

  for (const who of RESIDENTS) {
    const wh = snap?.where?.[who], here = people.figs[who].visible || Boolean(people.state.places[who]);
    bubbles.sync(who, here ? bubbleOf(wh, now, seenAtOf(who, wh?.said, now)) : null);
  }
}

let follow = null, followLock = false;
const followAt = new THREE.Vector3(), followD = new THREE.Vector3();
/** 她现在在哪（世界坐标，取到胸口高）：小人看得见就用小人，看不见就用摆位。 */
function followPos(who) {
  const f = people.figs[who];

  if (f?.visible) return f.getWorldPosition(followAt).add(followD.set(0, 0.9, 0));

  const pl = people.state.places[who];

  return pl?.at ? followAt.set(pl.at[0], pl.at[1] + 0.9, pl.at[2]) : null;
}

/** 她那间屋该剖开哪层：屋里是那一层，外面（菜地、码头、屋顶、灯室外廊……）就看外面。 */
const floorKeyOf = (who) => { const f = ROOMS[snap?.where?.[who]?.room]?.floor;

  return f != null && FLOOR_NAMES[f] ? String(f) : 'out'; };

const openKey = () => (rooms.state.open == null ? 'out' : String(rooms.state.open));
/** 切到她那层，镜头摆到她斜上方。 */
function aimAt(who) {
  const key = floorKeyOf(who);

  if (key !== openKey() || key === 'out') { followLock = true; segment(floorSeg, floorItems, key, openFloor); openFloor(key); followLock = false; }

  const p = followPos(who);

  if (!p) return;

  setFreeLook(false); free.forced = true; // 跟着她时一直绕着她转（镜头进了屋也不变成原地转头），退出跟随再放开
  const dir = new THREE.Vector3().subVectors(camera.position, controls.target).normalize();

  if (dir.y < 0.45) { dir.y = 0.45; dir.normalize(); }

  controls.target.copy(p);
  camera.position.copy(p).addScaledVector(dir, key === 'out' ? 9 : 6.5);
  controls.update();
}

function stopFollow() { if (!follow) return;

 follow = null; free.forced = false; tags.follow(null);

 if (snap) renderInfo(snap, { active, realNow: realNow(), roomName, onWho: toggleFollow, following: follow }); }

function toggleFollow(who) {
  if (follow === who) { stopFollow();

 return; }

  follow = who;
  tags.follow(who);
  aimAt(who);

  if (snap) renderInfo(snap, { active, realNow: realNow(), roomName, onWho: toggleFollow, following: follow });
}

const layout = { ...LAYOUT };

// ── 屋里（第 2 步）：选一层就揭顶，看得见这层的屋子和家具；点屋子看里面有什么 ──
// 2026-11-28 生活的动静（life3d.js）：洗衣机烘干机在转、衣服晾在哪、长桌上的菜、灶上的火、浴室热气、垃圾粉碎机、家具的小动画
const lifeFx = createLife(scene);
const rooms = createRooms(scene, { life: { skipPart: (f, p) => liftFx.skipPart(f, p) || lifeFx.skipPart(f, p), attachFloor: (...a) => { lifeFx.attachFloor(...a); liftFx.attachFloor(...a); } } });
const fishWindow = createFishWindow(scene);
rooms.clip(lighthouse.group);
rooms.clip(liftFx.group);
rooms.clip(scene.getObjectByName('land:near'));
let roomOpen = '';
// 悬浮栏（老爹在家、点家具浮出来的那些）跟屋子卡占同一块地方：开一个就收另一个
/** 老爹在屋子卡上做一件事（热、喝留给他的茶和菜）：发给 home-act，回那句话，刷新快照。 */
async function ownerAct(body) {
  try {
    const res = await fetch('/api/daughters/home-act', { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, confirm: true }) });
    const j = await res.json();

    return j.text || j.error || (j.ok ? '好了' : '没做成');
  } catch (e) {
    return `没做成：${e.message || e}`;
  } finally {
    lastData = performance.now();
    load();
  }
}
const panels = createPanels({ headers, getSnap: () => snap, reload: () => { lastData = performance.now(); load(); } });
const showRoom = (id) => { roomOpen = id;

 if (id) panels.hide();

 renderRoom(snap, id, ownerAct); };

const openPanel = (it) => { showRoom(''); panels.open(it); };

document.querySelector('#ownerBtn').addEventListener('click', () => openPanel({ panel: 'owner' }));
const roomTags = createRoomTags(showRoom);
const floorItems = [['out', '外面'], ...Object.entries(FLOOR_NAMES)];
function openFloor(k) {
  const f = k === 'out' ? null : Number(k);

  if (!followLock) stopFollow(); // 自己点了楼层：不跟了

  if (f != null && watch?.on) { watch.exit(); controls.enabled = true; controls.target.set(0, 9, 0); segment(camSeg, viewItems, '', goView); }

  rooms.open(f);
  lighthouse.setOpen(f != null);
  sea.uniforms.hole.value = 0;
  roomTags.sync(rooms.labels(), roomName);
  showRoom('');

  if (f != null) { free.forced = false; setFreeLook(false); const v = rooms.view(f); camera.position.set(...v.pos); controls.target.set(...v.target); controls.update(); }

  applySnap();
}

segment(floorSeg, floorItems, 'out', openFloor);
const held = attachKeys(globalThis);
const stick = attachStick(document.querySelector('#stick'));

// ── 守灯视角（watch.js）：此刻海上的事在场景里哪儿，转过去看。天上的彩虹、对面岛上的灯和鱼鲞不是 sealife 管的，这里补上位置 ──
const VILLAGE_EVENTS = new Set(['innLights', 'fishRacks']);
watch = createWatch({
  camera,
  canvas: renderer.domElement,
  bar: document.querySelector('#watchBar'),
  locate(ev) {
    if (VILLAGE_EVENTS.has(ev.model)) return land.villageAt;
    if (ev.model === 'rainbow') { const r = scene.getObjectByName('sky:rainbow');

 return r ? [r.position.x, 90, r.position.z] : null; }

    return life.whereIs(ev.key);
  },
  nameOf: (who) => (who === 'fish' ? '妹妹' : who === 'sister' ? '姐姐' : NAMES[who] || ''),
  roomNameOf: roomName,
  openLog: () => openPanel({ panel: 'watchlog', title: '守灯日志' })
});

if (startView === 'watch') { controls.enabled = false; watch.enter(); }

// ── 数据 ──
const realNow = () => (snap ? snap.realNow + (Date.now() - fetchedAt) : Date.now());
const hostNow = () => (snap ? Number(snap.now ?? snap.bathroom?.now ?? fetchedAt) + (Date.now() - fetchedAt) : Date.now());
/** 生活的动静要的：两个钟、剖开的哪层、风多大、下没下雨、画质最低档不放热气碎屑。 */
const peopleAt = () => [...RESIDENTS, 'owner'].map((w) => people.figs[w]).filter((f) => f?.visible).map((f) => [f.position.x, f.position.y, f.position.z]); // 扫地机器人要躲的人
const lifeCtx = () => ({ hostNow, realNow, open: rooms.state.open, wind: flags.wind, rain: flags.rain, lite: governor.state.level >= LEVELS.length - 1, people: peopleAt });
function roomsLit() { // 夜里亮灯的屋：有人在、而且没在睡
  const out = new Set();
  const w = snap?.where || {};

  for (const who of [...RESIDENTS, 'owner']) {
    const x = w[who];

    if (!x?.room || x.doing === 'sleep' || x.asleep) continue;
    if (x.room === 'middleDoor' || x.room === 'corridor') { out.add('sisterRoom'); out.add('fishRoom'); out.add('sanmeiRoom'); } else out.add(x.room); // 12-16 走廊尽头是三妹的屋
  }

  return out;
}

let flags = weatherFlags({});
function fogDensity() { return flags.fog ? 0.011 : flags.heavy ? 0.004 : flags.rain ? 0.0026 : 0.0006 + (flags.cloud / 100) * 0.0006; }

function applySnap() {
  if (!snap) return;

  flags = weatherFlags(snap);
  active = activeEvents(snap.events, realNow());
  const night = Number(snap.sky?.sun?.alt ?? 20) < -2;
  sky.update(snap, flags, active);
  land.setSeason(snap.sky?.season?.key || ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][new Date(realNow() + 8 * 3600e3).getUTCMonth()]);
  const c = sky.state.colors;
  scene.fog.color.set(c.horizon);
  scene.fog.density = fogDensity();
  sea.update(snap, { ...flags, wind: flags.wind + (active.some((e) => e.model === 'surf') ? 3 : 0) }, sky.state, scene.fog.density);
  const chairsIn = active.some((e) => e.model === 'chairsIn'); // 北风大：外廊的椅子搬进值班室
  const recline = reclineOf(snap.where, ROOMS); // 2026-11-12 灯室、值班室的躺椅放没放倒（12-16 带上 ROOMS：话里认出坐躺椅也算，跟小人一致）
  lighthouse.update(snap, { roomsLit: roomsLit(), night, chairsIn, recline });
  rooms.setChairsIn(chairsIn);
  rooms.setRecline(recline);
  rooms.setGoods(snap.bathroom, snap.chessBoard);
  { const sd = sky.state.sunDir; rooms.setRainbow(sd.y > 0.02 && sd.y < 0.6 && sd.x > 0.3 && !flags.rain && !flags.fog && flags.cloud < 60); } // 12-16 白珑的玻璃珠：晴天早上太阳在东边低处，西墙上有小彩虹

  lifeFx.update(snap, lifeCtx());
  fishWindow.update(active, rooms.state.open, c.light, { sunDir: sky.state.sunDir, cloud: flags.cloud, blocked: flags.blocked });
  land.update(snap, { active, night });
  life.update(active, { isNight: night, level: seaLevel(snap.tide?.level) });
  life.updateFun(snap.outdoor, snap.where);
  people.update(snap, layout, sky.state.colors.light, { open: rooms.state.open, rooms: ROOMS, hostNow: () => snap.now + (Date.now() - fetchedAt), chairsIn, rain: flags.rain }); // 11-28 rain：手上的伞外头下雨才撑开
  syncSound();
  // 光：白天太阳投影；夜里月亮在天上就让月光投影，不然只剩一点天光
  const sunUp = sky.state.sunDir.y > 0.02;
  const moonUp = sky.state.moonDir.y > 0.05 && snap.sky?.moon?.visible;
  hemi.color.set(c.zenith).lerp(new THREE.Color('#ffffff'), 0.45);
  hemi.groundColor.set(c.sea);
  hemi.intensity = 0.7 + c.light * 0.8; // 夜里也留一点天光，看得清轮廓（不额外点灯）

  if (c.light < 0.3) hemi.color.lerp(new THREE.Color('#7d8db0'), 0.5);
  if (sunUp) { sunLight.position.copy(sky.state.sunDir).multiplyScalar(160).add(sunLight.target.position); sunLight.color.set(sky.state.sunDir.y < 0.15 ? '#ffbe8a' : '#fff4e2'); sunLight.intensity = (flags.blocked ? 0.5 : 2.2) * Math.min(1, sky.state.sunDir.y * 5); }
  else if (moonUp) { sunLight.position.copy(sky.state.moonDir).multiplyScalar(160).add(sunLight.target.position); sunLight.color.set('#b8c6e0'); sunLight.intensity = 0.15 + (snap.sky.moon.illum || 0) * 0.45; }
  else sunLight.intensity = 0;

  sunLight.castShadow = shadowsOn && sunLight.intensity > 0.1;
  watch.refresh(snap, active);
  // 2026-11-21 人在候潮：名牌写「候潮·海滩」（她在候潮的哪儿），不写家里那间屋
  const hereName = (w) => (w?.houchao ? `候潮·${w.houchao.place || w.houchao.placeId || ''}` : roomName(w?.room));
  tags.set('fish', { name: NAMES.fish, room: hereName(snap.where?.fish), text: snap.where?.fish?.pose || snap.where?.fish?.text, inside: !people.state.places.fish?.visible, act: people.acting.fish });
  tags.set('sister', { name: NAMES.sister, room: hereName(snap.where?.sister), text: snap.where?.sister?.pose || snap.where?.sister?.text, inside: !people.state.places.sister?.visible, act: people.acting.sister });

  if (snap.where?.sanmei) tags.set('sanmei', { name: NAMES.sanmei, room: hereName(snap.where.sanmei), text: snap.where.sanmei.pose || snap.where.sanmei.text, inside: !people.state.places.sanmei?.visible, act: people.acting.sanmei }); // 12-16 三妹白珑：快照里有她才挂名牌

  if (snap.where?.owner?.room) tags.set('owner', { name: NAMES.owner, room: roomName(snap.where.owner.room), text: '', inside: !people.figs.owner.visible, act: people.acting.owner });

  renderInfo(snap, { active, realNow: realNow(), roomName, onWho: toggleFollow, following: follow });

  if (follow && !snap.where?.[follow]?.room) stopFollow(); // 她不在家了（白珑没快照之类）
  else if (follow && floorKeyOf(follow) !== openKey()) aimAt(follow); // 她走到别的层去了：跟过去

  if (roomOpen) renderRoom(snap, roomOpen, ownerAct);

  panels.refresh();
  roomTags.sync(rooms.labels(), roomName);
}

async function load() {
  try {
    // 测试用：?at=毫秒 看别的时刻（只有开发用的小服务认这个参数，控制台照旧给此刻的）
    const test = ['at', 'w', 'ev'].filter((k) => qs.get(k)).map((k) => `${k}=${encodeURIComponent(qs.get(k))}`).join('&');
    const r = await fetch(`/api/daughters/home${test ? `?${test}` : ''}`, { headers: headers() });

    if (r.status === 403 || r.status === 401) { banner('令牌没填或不对：在地址后面加 ?token=… 再打开。');

 return; }

    const j = await r.json();

    if (!j.ok) { banner(j.reason || '家的数据没取到');

 return; }

    snap = j; fetchedAt = Date.now();
    banner('');
    applySnap();
  } catch (error) { banner(`家的数据没取到：${error.message || error}`); }
}

// ── 循环：后台停画，回来接着画；数据 30 秒一刷，事件进度 10 秒重算 ──
const clock = new THREE.Clock();
let raf = 0, t = 0, frames = 0, fpsT = 0, fps = 0, calls = 0, tris = 0, lastData = 0, lastEvents = 0;
const perf = document.querySelector('#perf');
const ndcOf = (x, y) => new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
const proj = new THREE.Vector3();
function project(v) { if (!v) return null;

 proj.copy(v).project(camera);

 if (proj.z > 1 || proj.z < -1 || Math.abs(proj.x) > 1.1 || Math.abs(proj.y) > 1.1) return null;

 return [(proj.x + 1) / 2 * innerWidth, (1 - proj.y) / 2 * innerHeight]; }

function frame() {
  raf = requestAnimationFrame(frame);
  const dt = Math.min(0.1, clock.getDelta());
  t += dt;
  const now = performance.now();

  if (now - lastData > 30_000) { lastData = now; load(); }
  else if (snap && now - lastEvents > 10_000) { lastEvents = now; const a = activeEvents(snap.events, realNow());

 if (a.map((e) => e.key).join(',') === active.map((e) => e.key).join(',')) {active = a; syncSound();} else {applySnap();} }

  if (watch.on) watch.tick(dt, held);
  else {
    if (follow && (held.size > 0 || stick[0] || stick[1])) stopFollow(); // 自己挪镜头：不跟了

    if (follow) { const p = followPos(follow); // 跟着她：看着的点慢慢追上她，镜头一起平移（转角度、远近照样能拖）

      if (p) { followD.subVectors(p, controls.target).multiplyScalar(Math.min(1, dt * 4)); camera.position.add(followD); controls.target.add(followD); } }

    if (held.size > 0 || stick[0] || stick[1]) { // WASD、手机摇杆：镜头和它看着的点一起挪
      const fwd = new THREE.Vector3().subVectors(controls.target, camera.position);
      const d = new THREE.Vector3(...moveDelta(held, [fwd.x, fwd.z], fwd.length(), dt)).add(new THREE.Vector3(...stickMove(stick, [fwd.x, fwd.z], fwd.length(), dt)));
      camera.position.add(d); controls.target.add(d);
    }

    syncCamera();
    controls.update();
  }

  governor.tick(dt);
  sky.tick(dt, t, camera);
  sea.tick(dt, t);
  lighthouse.tick(dt, t, sea.uniforms);
  life.tick(dt, t);
  fishWindow.tick(t, camera.position.y < LAYOUT.floors[1] && Math.hypot(camera.position.x, camera.position.z) < 8, camera.position.y);
  people.tick(dt, t, camera, { lite: governor.state.level >= LEVELS.length - 1 }); // 最低画质档：走路不压扁、不翻面动画
  liftFx.tick(dt);
  lifeFx.tick(dt, t, lifeCtx());
  renderer.info.reset();
  renderer.render(scene, camera);
  calls = Math.max(calls * 0.9, renderer.info.render.calls); tris = renderer.info.render.triangles;

  for (const who of [...RESIDENTS, 'owner']) { const xy = snap && (who !== 'owner' || snap.where?.owner?.room) && (who !== 'sanmei' || snap.where?.sanmei) ? project(people.tagAnchor(who, camera)) : null;
    tags.place(who, xy, !people.figs[who].visible);

    if (who !== 'owner') bubbles.place(who, xy); }

  bubbleT += dt;

  if (bubbleT >= 0.2) { bubbleT = 0; syncBubbles(); }

  for (const r of rooms.labels()) roomTags.place(r.id, project(r.at));

  frames++; fpsT += dt;

  if (fpsT >= 0.5) { fps = frames / fpsT; frames = 0; fpsT = 0; perf.textContent = `${fps.toFixed(0)} 帧/秒 · 绘制 ${renderer.info.render.calls} 次 · ${(tris / 1000).toFixed(0)}k 面 · 画质${LEVELS[governor.state.level].name}`; globalThis.__home3d.fps = fps; }
}

function start() { if (!raf) { clock.getDelta(); raf = requestAnimationFrame(frame); } }

function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else { governor.skip(); start();

 if (performance.now() - lastData > 30_000) { lastData = performance.now(); load(); } } });
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
// 屋里滚轮：往前往后走，不是拉远拉近
renderer.domElement.addEventListener('wheel', (e) => {
  if (!free.on) return;

  camDir.subVectors(controls.target, camera.position).normalize().multiplyScalar(Math.max(-1.5, Math.min(1.5, -e.deltaY * 0.004)));
  camera.position.add(camDir);
  controls.target.add(camDir);
}, { passive: true });
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
// 鼠标移到能点的家具上：变小手，提示是什么（只在剖开看屋里时；隔一帧查一次）
let hoverPending = false;
renderer.domElement.addEventListener('pointermove', (e) => {
  if (rooms.state.open == null || hoverPending || e.pointerType === 'touch') return;

  hoverPending = true;
  requestAnimationFrame(() => {
    hoverPending = false;
    const f = rooms.pickFurniture(ndcOf(e.clientX, e.clientY), camera);
    renderer.domElement.style.cursor = f ? 'pointer' : '';
    renderer.domElement.title = f ? `${f.title}（点开看看）` : '';
  });
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < (e.pointerType === 'touch' ? 12 : 5)) { // 手指点下去总会蹭一点
    const ndc = ndcOf(e.clientX, e.clientY);

    if (!people.pick(ndc, camera)) { // 没点中她：先看点中哪件家具（浮出它的悬浮栏），再看点在哪间屋
      const f = rooms.pickFurniture(ndc, camera);

      if (f) openPanel(f); else { const id = rooms.pick(ndc, camera);

 if (id) showRoom(id); }
    }
  }

  downAt = null;
});

/**
 * 测帧率用：连着画 n 帧，每帧都等显卡画完（读一个像素），算平均每帧多少毫秒。页面在后台时浏览器不给动画帧，这个照样能测。
 * w、h：按多大的画布测（默认 1600×900、倍率 1.25，像一台普通笔记本）；测完恢复原样。
 */
function bench(n = 120, w = 1600, h = 900, ratio = 1.25) {
  const old = [innerWidth, innerHeight, renderer.getPixelRatio()];
  renderer.setPixelRatio(ratio); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  const gl = renderer.getContext(), px = new Uint8Array(4);
  let maxCalls = 0, maxTris = 0;
  const one = (dt) => { t += dt;

 if (watch.on) watch.tick(dt, held); else { syncCamera(); controls.update(); }

 sky.tick(dt, t, camera); sea.tick(dt, t); lighthouse.tick(dt, t, sea.uniforms); life.tick(dt, t); people.tick(dt, t, camera); liftFx.tick(dt); renderer.info.reset(); renderer.render(scene, camera); maxCalls = Math.max(maxCalls, renderer.info.render.calls); maxTris = Math.max(maxTris, renderer.info.render.triangles); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };

  for (let i = 0; i < 10; i++) one(1 / 60);

  const t0 = performance.now();

  for (let i = 0; i < n; i++) one(1 / 60);

  const ms = (performance.now() - t0) / n;
  governor.skip();
  renderer.setPixelRatio(old[2]); renderer.setSize(old[0], old[1]); camera.aspect = old[0] / old[1]; camera.updateProjectionMatrix();

  return { msPerFrame: Math.round(ms * 100) / 100, fpsCap: Math.round(1000 / ms), calls: maxCalls, triangles: maxTris, size: `${w}x${h}@${ratio}` };
}

globalThis.__home3d = { free, renderer, scene, camera, controls, goView, bench, applySnap, openFloor, showRoom, openPanel, rooms, people, life, lifeFx, lift: liftFx, watch, governor, stick, phone, fishWindow, sound, get snap() { return snap; }, get active() { return active; }, get flags() { return flags; }, fps: 0, BASE_Y, top: towerTop() };
lastData = performance.now();
load().then(start);
