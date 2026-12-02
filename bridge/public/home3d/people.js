// 3D 家：她们俩。站在「在哪」（共享/家/在哪-*.json，接口 where）写的那间屋：
// 外面看得见的地方（灯室玻璃里、外廊、露台、门廊）就站在那儿；在屋里的（第 2 阶段才剖开屋子）先在塔外那一层挂个名牌。
// 头上一行小字写在干嘛（她自己写的那句，原样）。点她或名牌，弹出完整人设图。老爹在家也有立牌（11-22 起），点他打开「老爹在家」。
// 2026-11-05 老大定：形象用立牌——从两张 Q版三视图抠的正、侧、背三张（public/home3d/standee/，scripts/home3d-cut-standees.py 抠的），
// 始终竖着朝镜头（只绕竖轴转），按镜头在她哪边换哪一张（logic.standeeView），脚底一圈影子。
// 代码搭的 Q 版小人（chibi.js）留作后备：?figure=chibi，或者立牌图没取到时自动换回去。
import * as THREE from 'three';
import { CHIBI, CHIBI_SCALE } from './chibi.js';
import { buildFigure } from './build.js';
import { houchaoPlace, placeOf, seaLevel, standeeView } from './logic.js';
import { makeHands, animateHeld } from './life3d.js';
import { heldItems, umbrellaOpen, hopPose, settlePose, HOP } from './life-data.js';
import { bodyBlocked, freeOffset } from './spot-free.js';
import { outingPose } from './walk.js';
import { groundY } from './terrain.js';
import { towerRadius } from './scene-parts.js';
import { walkRoute, pointAt, walkSpeed, walkVisible, floorAtY } from './walk.js';

export const NAMES = Object.freeze({ fish: '小鲸鱼', sister: '克劳德姐姐', owner: '老爹' });
const HEIGHT = 1.25; // 小人在场景里多高（米）
const STANDEE_H = 1.5; // 立牌整张图多高（米）：图里头发、头饰顶到图边，人比小人显得高一点
/** 11-13 走路要时间：接口说她什么时候走到（busy.walkUntil），就照那个快慢走；没说的照原来（最多 25 秒走完）。 */
const paceSpeed = (len, busy, now) => { const left = busy?.walkUntil && now ? (Number(busy.walkUntil) - now) / 1000 : 0;

  return left > 3 ? Math.max(0.45, len / left) : walkSpeed(len); };
// 2026-11-22 老大：「把我也加进家里去，让她们能看见我」。老爹的立牌是照他的人设图生的 Q 版三视图抠的（scripts/home3d-cut-standees.py owner），
// 大人，比姐妹俩高一截；不走路，在家点到哪间屋就站在哪间屋（接口 where.owner，ownerHere 三小时内有效）。
const STANDEE_SCALE = Object.freeze({ fish: CHIBI_SCALE.fish, sister: CHIBI_SCALE.sister, owner: 1.2 });
const RECLINED_TILT = 1.05; // 躺椅放倒时人往后仰多少（弧度，从竖直算；平躺是 π/2）
const STROLL_STEPS = 1.15 / HOP.stepLen; // 散步 1.15 米/秒（walk.js 的 STROLL_SPEED）一秒几步
const PAD_PX = 8; // 抠图时四边留的空（像素），脚底要往下挪这么多
const VIEWS = ['front', 'side', 'back'];

/** 脚底那圈影子：中间深、往外淡的圆。 */
function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)'); grad.addColorStop(0.6, 'rgba(0,0,0,0.25)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function createPeople(scene, { onPick, tokenQuery = '', figure = 'standee' } = {}) {
  const group = new THREE.Group();
  group.name = 'people';
  scene.add(group);
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false });
  const figs = {};
  const kind = {}; // who → 'standee' | 'chibi'

  function makeChibi(who) {
    const f = buildFigure(CHIBI[who](), { name: `chibi:${who}`, outline: 0.006 });
    f.scale.setScalar(HEIGHT * CHIBI_SCALE[who]);
    return f;
  }
  function makeStandee(who) {
    const f = new THREE.Group();
    f.name = `standee:${who}`;
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.04, side: THREE.DoubleSide });
    const card = new THREE.Mesh(geo, mat);
    card.name = `standee:${who}:card`;
    card.renderOrder = 1;
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), shadowMat);
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.03; shadow.renderOrder = 0;
    f.add(shadow, card);
    f.userData.card = card;
    f.userData.shadow = shadow;
    f.userData.tex = {};
    f.userData.view = '';
    const loader = new THREE.TextureLoader();
    let failed = false;
    for (const v of VIEWS) {
      loader.load(`/home3d/standee/${who}-${v}.png${tokenQuery}`, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        f.userData.tex[v] = tex;
        if (!f.userData.view) setView(f, standeeView(0, 0));
      }, undefined, () => { if (!failed) { failed = true; if (who === 'owner') f.userData.broken = true; else swapToChibi(who); } }); // 老爹没有小人后备：图取不到就不露
    }
    return f;
  }
  function setView(f, { view, flip }) {
    const tex = f.userData.tex[view] || f.userData.tex.front;
    if (!tex) return;
    const card = f.userData.card;
    if (card.material.map !== tex) { card.material.map = tex; card.material.needsUpdate = true; }
    const img = tex.image, aspect = img.width / img.height;
    const h = STANDEE_H * STANDEE_SCALE[f.userData.who];
    card.scale.set(h * aspect * (flip ? -1 : 1), h, 1);
    card.userData.base = [card.scale.x, card.scale.y]; // 11-28 每帧按这个乘蹦跳的压扁拉长、翻面
    card.position.y = -(PAD_PX / img.height) * h; // 图底下留的那点空让出来，脚踩在地上
    card.userData.baseY = card.position.y;
    f.userData.view = `${view}${flip ? ':flip' : ''}`;
  }
  function swapToChibi(who) {
    const old = figs[who];
    const f = makeChibi(who);
    f.userData.who = who;
    f.visible = old ? old.visible : false;
    if (old) { f.position.copy(old.position); f.rotation.copy(old.rotation); group.remove(old); }
    group.add(f);
    figs[who] = f;
    kind[who] = 'chibi';
  }
  for (const who of ['fish', 'sister']) {
    kind[who] = figure === 'chibi' ? 'chibi' : 'standee';
    const f = kind[who] === 'chibi' ? makeChibi(who) : makeStandee(who);
    f.userData.who = who;
    f.visible = false;
    group.add(f);
    figs[who] = f;
  }
  { // 老爹：只有立牌
    const f = makeStandee('owner');
    f.userData.who = 'owner';
    f.visible = false;
    group.add(f);
    figs.owner = f;
    kind.owner = 'standee';
  }
  // 2026-11-10 老大：两辆自行车，一人一辆；没人骑就停在门前路边
  const BIKES = { fish: { c: '#5aa0c8', park: [-2.6, 13.2], face: 90 }, sister: { c: '#e8833a', park: [-2.6, 14.3], face: 90 } };
  function makeBike(color) {
    const g = new THREE.Group(), frame = new THREE.MeshLambertMaterial({ color }), dark = new THREE.MeshLambertMaterial({ color: '#33363a' });
    const rod = (a, b, r, mat) => { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, A.distanceTo(B), 6), mat); m.position.copy(A).lerp(B, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()); g.add(m); };
    const wheels = [];
    for (const z of [-0.52, 0.52]) { const w = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.03, 8, 22), dark); w.rotation.y = Math.PI / 2; w.position.set(0, 0.33, z); g.add(w); wheels.push(w); }
    const seat = [0, 0.82, -0.2], head = [0, 0.86, 0.34], crank = [0, 0.33, 0];
    rod([0, 0.33, -0.52], seat, 0.022, frame); rod(seat, crank, 0.026, frame); rod(crank, head, 0.026, frame); rod(seat, head, 0.024, frame); rod([0, 0.33, 0.52], head, 0.024, frame); rod(head, [0, 1, 0.3], 0.02, dark); rod([-0.24, 1, 0.3], [0.24, 1, 0.3], 0.018, dark);
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.05, 0.26), dark); saddle.position.set(0, 0.86, -0.22); g.add(saddle);
    g.userData.wheels = wheels;
    return g;
  }
  const bikes = {};
  for (const who of ['fish', 'sister']) { bikes[who] = makeBike(BIKES[who].c); bikes[who].name = `bike:${who}`; group.add(bikes[who]); }
  function makeRod() {
    const g = new THREE.Group(), base = new THREE.Vector3(0, 0.8, 0.15), tip = new THREE.Vector3(0, 2.5, 2.7), pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.03, base.distanceTo(tip), 6), new THREE.MeshLambertMaterial({ color: '#7d6a4a' }));
    pole.position.copy(base).lerp(tip, 0.5); pole.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tip.clone().sub(base).normalize()); g.add(pole);
    const lineGeo = new THREE.BufferGeometry().setFromPoints([tip, tip.clone()]), line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: '#eef2f4', transparent: true, opacity: 0.8 })); g.add(line);
    const float = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshLambertMaterial({ color: '#e8503a' })); g.add(float);
    g.userData = { tip, lineGeo, float };
    g.visible = false;
    return g;
  }
  const rods = {};
  for (const who of ['fish', 'sister']) { rods[who] = makeRod(); rods[who].name = `rod:${who}`; group.add(rods[who]); }
  // 2026-11-10 天台晒的衣服：11-28 起九处晾衣的地方都照数据挂，挪到 life3d.js（这里不再画）
  // 2026-11-28 手上拿着的（where.holding）：垃圾袋、盘子、洗衣篮、伞、毛巾、茶杯、书……挂在手边，空手就收起来
  const holds = { fish: { key: '', g: null }, sister: { key: '', g: null } };
  const outing = { fish: false, sister: false }, held = {}; // held：出门前她在哪（画面晚一点，这段时间还照那儿画）
  const state = { places: {}, where: {}, light: 1 };
  const SIDE = { fish: 0, sister: 1 };
  const walkers = { fish: null, sister: null }; // 走在路上的：{ route, dist, speed, head }
  const last = {}; // 上次她在哪：{ room, at, key }
  let args = { layout: null, open: null, rooms: null, hostNow: () => Date.now() };

  /** 这一份「在哪」：两个人挤一张床时标上 shared，一人睡一边（不标就叠在一起，只看得见一个）。 */
  function whereOf(who) {
    const wh = state.where[who], o = state.where[who === 'fish' ? 'sister' : 'fish'];
    const zz = (x) => x?.doing === 'sleep' || Boolean(x?.asleep);
    const sameSeat = wh?.spot && o?.spot === wh.spot; // 11-10：两个人都在同一个座位上

    return wh && o?.room === wh.room && ((zz(wh) && zz(o)) || sameSeat) ? { ...wh, shared: true } : wh;
  }
  /** 站哪：两个人落在同一处才标 together 错开，一个人就站那个点本身。 */
  function placeFor(who, open) {
    const { layout, rooms } = args, other = who === 'fish' ? 'sister' : 'fish', wh = whereOf(who), o = whereOf(other), chairsIn = state.chairsIn;
    // 2026-11-21 人在候潮（在哪里有 houchao）：站到对面候潮岛上她在的那个地方；两个人在同一处就错开一点
    if (wh?.houchao) {
      const sameSpot = o?.houchao && (o.houchao.placeId ? o.houchao.placeId === wh.houchao.placeId : o.houchao.x === wh.houchao.x && o.houchao.y === wh.houchao.y);
      const hc = houchaoPlace(wh, SIDE[who], { together: Boolean(sameSpot) });
      if (hc) return hc;
    }
    const me = { ...wh, who, chairsIn }, here = placeOf(me, 0, layout, { open, rooms });
    const there = o?.room && o.room === wh?.room ? placeOf({ ...o, who: other, chairsIn }, 0, layout, { open, rooms }) : null;
    const together = Boolean(there) && Math.hypot(here.at[0] - there.at[0], here.at[2] - there.at[2]) < 0.5;

    return placeOf({ ...me, together }, SIDE[who], layout, { open, rooms, freeOff: freeOffset });
  }
  /** 她在屋里站哪，跟现在剖开看哪层没关系（路的起点、终点用这个）。 */
  function homeSpot(who) {
    const { layout, rooms } = args, wh = whereOf(who);
    if (!wh?.room || !rooms) return null;
    void layout;
    return placeFor(who, rooms[wh.room]?.floor ?? null);
  }
  /** 接口说她换了地方：从上次的地方沿路走过去（第一次打开页面不走，就在那儿）。 */
  function planWalk(who) {
    const home = homeSpot(who);
    if (!home) return;
    const room = state.where[who].room, key = `${room}:${home.at[0]}:${home.at[2]}`, prev = last[who];
    last[who] = { room, at: home.at, key };
    if (!prev || prev.key === key || prev.room === 'houchao') return; // 从候潮回来：不走那么远的路，直接在家里出现
    const route = walkRoute(prev.room, prev.at, room, home.at);
    walkers[who] = { route, dist: 0, speed: paceSpeed(route.len, state.where[who]?.busy, args.hostNow?.()), head: figs[who].userData.face ?? 180 };
  }
  /** 站定（没在走）时放哪：照 placeOf。 */
  function settle(who) {
    const { layout, open, rooms } = args, wh = whereOf(who);
    void layout; void rooms;
    const pl = placeFor(who, open);
    state.places[who] = pl;
    const f = figs[who];
    f.visible = pl.houchao ? open == null : Boolean(wh?.room) && pl.visible && (open == null || pl.floor === open); // 在候潮的：只在外面看时露出来
    f.position.set(...pl.at);
    f.userData.face = pl.face;
    f.userData.lying = Boolean(pl.lying);
    f.userData.lieFace = pl.lieFace; // 2026-11-19 灯室小躺床：平躺时脚朝哪
    f.userData.reclined = Boolean(pl.reclined); // 2026-11-12 躺椅放倒了：半躺
    if (kind[who] === 'chibi') f.rotation.y = Math.PI - (pl.face * Math.PI) / 180;
  }

  /**
   * light：环境亮度（0～1，天色那边算的），立牌不吃光，按它压暗一点，夜里不会白得发亮。
   * open：剖开看的那层（null = 在外面看）；rooms：interior.js 的 ROOMS。剖开时只露这一层的人，站在她那间屋里。
   */
  function update(snap, layout, light = 1, { open = null, rooms = null, hostNow = () => Date.now(), chairsIn = false, rain = false } = {}) {
    state.chairsIn = chairsIn;
    const w = { ...snap.where };
    state.where = w;
    state.light = light;
    state.seaY = seaLevel(snap.tide?.level);
    args.layout = layout; args.open = open;
    args = { layout, open, rooms, hostNow };
    const shade = 0.42 + 0.58 * Math.min(1, (open != null ? Math.max(light, 0.75) : light) * 1.3); // 屋里点着灯
    for (const who of ['fish', 'sister']) {
      const out = outingPose(w[who], hostNow());

      if (out?.pending) w[who] = held[who] || { ...w[who], room: 'porch', spot: '', text: '', override: undefined };
      else if (!out) held[who] = w[who];

      outing[who] = Boolean(out && !out.pending);

      if (w[who]?.houchao) { // 人在候潮：不在家里走，直接站到候潮那个地方（换个地方也是直接出现）
        outing[who] = false; walkers[who] = null; settle(who);
        const at = state.places[who]?.at || [0, 0, 0];
        last[who] = { room: 'houchao', at, key: `houchao:${at[0]}:${at[2]}` };
      } else if (outing[who]) walkers[who] = null;
      else { planWalk(who); if (!walkers[who]) settle(who); }

      if (kind[who] !== 'chibi') figs[who].userData.card.material.color.setScalar(shade);
    }
    for (const who of ['fish', 'sister']) syncHeld(who, snap.where?.[who], hostNow(), rain);
    state.places.owner = w.owner?.room ? ownerPlace(w.owner, layout, open, rooms) : null;
    const of = figs.owner, op = state.places.owner;
    of.visible = Boolean(op) && !of.userData.broken && op.visible && (open == null || op.floor === open);
    if (op) {
      of.position.set(...op.at);
      of.userData.face = op.face;
      of.userData.lying = Boolean(op.lying);
      of.userData.lieFace = op.lieFace;
      of.userData.reclined = Boolean(op.reclined);
    }
    of.userData.card.material.color.setScalar(shade);
    state.open = open;
  }
  /** 老爹站哪：照 placeOf；跟她俩谁站到一块了（半米内）就挪到旁边空地，别叠成一个。 */
  function ownerPlace(wh, layout, open, rooms) {
    const pl = placeOf({ ...wh, who: 'owner' }, 0, layout, { open, rooms });
    // 她还在路上的，按她要走到的地方算（不然她走到了正好跟老爹叠上）
    const spots = ['fish', 'sister'].map((who) => (outing[who] ? null : walkers[who] ? homeSpot(who) : state.places[who])).filter((p) => p?.at && (p.visible || p.inside));
    const near = (x, z) => spots.some((p) => Math.abs(p.at[1] - pl.at[1]) < 1 && Math.hypot(p.at[0] - x, p.at[2] - z) < 0.5);
    if (!near(pl.at[0], pl.at[2])) return pl;
    // 先试 freeOffset 找的那格空地（不撞家具）；姐姐跟妹妹挤一处时那格已经被姐姐占了，再试反过来那一格
    const [fx, fz] = open != null && pl.inside ? freeOffset(open, pl.room, pl.at[0], pl.at[2], 0) : [0.75, 0.25];
    const blocked = (x, z) => open != null && pl.inside && bodyBlocked(open, x, z, pl.at[1]);
    const free = ([a, b]) => (a || b) && !near(pl.at[0] + a, pl.at[2] + b) && !blocked(pl.at[0] + a, pl.at[2] + b);
    const [dx, dz] = [[fx, fz], [-fx, -fz], [-0.75, 0.25], [0.75, -0.25], [0, 0.8]].find(free) ?? [-0.75, 0.25];
    return { ...pl, at: [pl.at[0] + dx, pl.at[1], pl.at[2] + dz] };
  }

  /** 走一帧：往前挪、朝着走的方向；走到了就站定。立牌走路一颠一颠，左右微微晃。 */
  function stepWalker(who, dt) {
    const k = walkers[who], f = figs[who];
    k.dist += k.speed * dt;
    const p = pointAt(k.route, k.dist);
    if (p.done) { walkers[who] = null; settle(who); f.userData.settleT = 0; return; } // 到了：最后轻轻一蹦站定
    if (p.head != null) k.head = p.head;
    f.visible = walkVisible(p, args.open);
    // 2026-11-28 老大：走路像纸片人——每一步往上一蹦（按走了多远算步数，跟帧率无关），落地压扁、半空拉长，左右轮流歪一点
    const hp = hopPose(k.dist / HOP.stepLen);
    f.position.set(p.at[0], p.at[1] + hp.y, p.at[2]);
    f.userData.face = k.head;
    f.userData.lying = false;
    f.userData.reclined = false;
    f.userData.sway = hp.roll;
    f.userData.hop = hp;
    if (kind[who] === 'chibi') f.rotation.y = Math.PI - (k.head * Math.PI) / 180;
    state.places[who] = { ...state.places[who], at: p.at, visible: f.visible, floor: floorAtY(p.at[1]), walking: true };
  }

  /** 在外面走 / 骑：位置全照 outingPose 算，页面什么时候打开看到的都一样。 */
  function stepOuting(who, dt, t) {
    const p = outingPose(state.where[who], args.hostNow()), f = figs[who];

    if (!p || p.pending) { outing[who] = false; settle(who); return; }

    const head = p.head ?? f.userData.face ?? 180, a = (head * Math.PI) / 180, side = SIDE[who] ? 0.35 : -0.35, riding = p.kind === 'bike';
    const x = p.at[0] + Math.cos(a) * side, z = p.at[2] + Math.sin(a) * side, y = p.at[1];

    f.visible = args.open == null;
    const hp = riding ? null : hopPose(t * (STROLL_STEPS)); // 外头散步也一蹦一蹦（按时间算步数，两边看到的一样快）
    f.position.set(x, y + (riding ? 0.42 : hp.y), z);
    f.userData.face = head;
    f.userData.lying = false;
    f.userData.reclined = false;
    f.userData.sway = riding ? 0 : hp.roll;
    f.userData.hop = hp;
    if (kind[who] === 'chibi') f.rotation.y = Math.PI - a;
    state.places[who] = { ...state.places[who], at: [x, y, z], visible: f.visible, floor: 1, walking: true };
    last[who] = { room: 'park', at: [x, y, z], key: `park:${x}:${z}` }; // 走完回家时从这儿接着走

    if (riding) { const b = bikes[who]; b.userData.riding = true; b.visible = f.visible; b.position.set(x, y, z); b.rotation.y = Math.PI - a; for (const w of b.userData.wheels) w.rotation.x += dt * 12; }
  }
  /** 没人骑的车停回路边。 */
  function parkBikes() {
    for (const who of ['fish', 'sister']) {
      const b = bikes[who], c = BIKES[who];

      if (b.userData.riding) { b.userData.riding = false; continue; }

      b.visible = args.open == null;
      b.position.set(c.park[0], groundY(c.park[0], c.park[1]), c.park[1]);
      b.rotation.y = Math.PI - (c.face * Math.PI) / 180;
    }
  }

  /** 手上拿的换没换：换了才重做那个小模型。伞：下雨又在外头就撑开举过头顶。 */
  function syncHeld(who, wh, now, rain) {
    const items = heldItems(wh, now).map((k) => (k === 'umbrella' && umbrellaOpen(wh, { outing: outing[who], rain }) ? 'umbrella:open' : k)), key = items.join('+'), h = holds[who];

    if (key === h.key) return; // 数据里是什么就画什么：拿的换了就换，空手（null）就收

    if (h.g) group.remove(h.g);

    h.key = key; h.g = items.length > 0 ? makeHands(items) : null;

    if (h.g) { h.g.visible = false; group.add(h.g); }
  }
  /** 每帧把手上的东西挂到她手边：立牌朝着镜头，东西在她右手那边、稍微靠前；躺着、半躺着、看不见的时候收起来。 */
  function placeHeld(who) {
    const h = holds[who], f = figs[who];

    if (!h.g) return;

    h.g.visible = f.visible && !f.userData.lying && !f.userData.reclined;

    if (!h.g.visible) return;

    const s = kind[who] === 'chibi' ? (HEIGHT * CHIBI_SCALE[who]) / STANDEE_H : STANDEE_SCALE[who];
    const ry = kind[who] === 'chibi' ? Math.PI - ((f.userData.face ?? 180) * Math.PI) / 180 : f.userData.card.rotation.y; // 立牌：朝镜头那面；小人：脸朝的方向
    h.g.scale.setScalar(s); // 左右手的位置在 makeHands 里（右手 +x、左手 -x、朝前 +z）
    h.g.position.set(f.position.x, f.position.y + (f.userData.settleY || 0), f.position.z);
    h.g.rotation.y = ry;
    h.g.rotation.z = f.userData.sway || 0;
  }

  const camPos = new THREE.Vector3();
  /** 翻面：要换到另一面（侧面朝向变了、镜头绕过去了）时，横着缩到 0 再翻过来，0.18 秒；返回这一帧横向乘多少。 */
  function turnView(f, want, dt, lite) {
    const key = `${want.view}${want.flip ? ':flip' : ''}`;

    if (lite || !f.userData.view) { if (f.userData.view !== key) setView(f, want); f.userData.turn = null;

 return 1; }

    if (!f.userData.turn && key !== f.userData.view) f.userData.turn = { to: want, key, t: 0, swapped: false };

    const tr = f.userData.turn;

    if (!tr) return 1;

    if (tr.key !== key) { tr.to = want; tr.key = key; }

    tr.t += dt / HOP.turn;

    if (tr.t >= 0.5 && !tr.swapped) { setView(f, tr.to); tr.swapped = true; }
    if (tr.t >= 1) { f.userData.turn = null; if (f.userData.view !== key) setView(f, want);

 return 1; }

    return Math.max(0.03, Math.abs(Math.cos(Math.PI * tr.t)));
  }

  function tick(dt, t, camera, { lite = false } = {}) {
    if (camera) camera.getWorldPosition(camPos);
    for (const who of ['fish', 'sister', 'owner']) { // 老爹不走路（outing、walkers 里没有他），只跟着镜头转、喘气
      const f = figs[who];
      f.userData.sway = 0;
      f.userData.hop = null;
      if (outing[who]) stepOuting(who, dt, t);
      else if (walkers[who]) stepWalker(who, dt);
      if (!f.userData.hop) f.userData.settleT = (f.userData.settleT ?? 9) + dt;
      const hop = lite ? { y: 0, sx: 1, sy: 1 } : f.userData.hop || settlePose(f.userData.settleT);
      f.userData.settleY = f.userData.hop ? 0 : hop.y;
      if (!f.visible) continue;
      if (kind[who] === 'chibi') { // 站着也会轻轻晃
        const s = HEIGHT * CHIBI_SCALE[who];
        f.scale.set(s * hop.sx, s * hop.sy * (1 + Math.sin(t * 2.1 + (who === 'fish' ? 0 : 1.7)) * 0.012), s * hop.sx);
        f.rotation.z = Math.sin(t * 0.9 + (who === 'fish' ? 0.4 : 2)) * 0.025 + f.userData.sway;
        continue;
      }
      if (!camera) continue;
      const card = f.userData.card;
      if (f.userData.lying) { // 睡着：平躺在床上，头朝枕头那头（北），正面朝上
        setView(f, { view: 'front', flip: false });
        // 2026-11-19 灯室的小躺床是顺着玻璃横摆的：placeOf 给了 lieFace（脚朝的方位角）就转过去，别的床照旧头朝北
        const lieA = ((f.userData.lieFace ?? 180) * Math.PI) / 180, k = (STANDEE_H * STANDEE_SCALE[who]) / 2 - 0.15;
        card.rotation.set(-Math.PI / 2, Math.PI - lieA, 0, 'YXZ'); // 图的上边（头）转到北边（lieFace 180）
        card.position.set(Math.sin(lieA) * k, 0.06, -Math.cos(lieA) * k); // 脚朝 lieFace、头在反方向，整个人落在床当中
        f.userData.shadow.visible = false;
        continue;
      }
      if (f.userData.reclined) { // 躺椅放倒了：正面朝上斜靠着，头朝椅背那头（脸朝的反方向）
        setView(f, { view: 'front', flip: false });
        card.rotation.set(-RECLINED_TILT, Math.PI - ((f.userData.face ?? 180) * Math.PI) / 180, 0, 'YXZ');
        { const a = ((f.userData.face ?? 180) * Math.PI) / 180; card.position.set(Math.sin(a) * 0.5, (card.userData.baseY ?? 0) + 0.2, -Math.cos(a) * 0.5); } // 脚落在脚托上，身子顺着椅背往后
        f.userData.shadow.visible = false;
        continue;
      }
      f.userData.shadow.visible = true;
      card.rotation.set(0, card.rotation.y, f.userData.sway, 'XYZ');
      card.position.x = 0; card.position.z = 0; // 刚从床上起来：躺着时挪到床当中的那点还回去
      if (card.userData.baseY != null) card.position.y = card.userData.baseY + f.userData.settleY; // 从躺椅上坐起来：抬高的那点还回去；站定那一蹦
      const dx = camPos.x - f.position.x, dz = camPos.z - f.position.z;
      card.rotation.y = Math.atan2(dx, dz); // 竖着朝镜头，只绕竖轴转
      const camAz = (Math.atan2(dx, -dz) * 180) / Math.PI;
      const turnK = turnView(f, standeeView(f.userData.face ?? 180, camAz), dt, lite); // 换面的时候翻一下
      const base = card.userData.base || [card.scale.x, card.scale.y];
      card.scale.set(base[0] * hop.sx * turnK, base[1] * hop.sy * (1 + Math.sin(t * 1.8 + (who === 'fish' ? 0 : 1.7)) * 0.006), 1); // 蹦跳压扁拉长、轻轻喘气
    }
    parkBikes();
    for (const who of ['fish', 'sister']) { placeHeld(who); if (holds[who].g?.visible) animateHeld(holds[who].g, t); }
    for (const who of ['fish', 'sister']) {
      const wh = state.where[who], r = rods[who], f = figs[who];
      r.visible = /钓鱼/.test(String(wh?.override?.why || wh?.text || '')) && !holds[who].key.includes('rod') && !outing[who] && !walkers[who] && args.open == null && f.visible; // 11-28 手上已经拿着鱼竿（holding）就不再画这根

      if (!r.visible) continue;

      const a = ((f.userData.face ?? 180) * Math.PI) / 180, { tip, lineGeo, float } = r.userData, wy = (state.seaY ?? 0) - f.position.y + Math.sin(t * 1.4) * 0.05, fz = 5.2;
      r.position.copy(f.position);
      r.rotation.y = Math.PI - a;
      float.position.set(0, wy, fz);
      lineGeo.attributes.position.setXYZ(0, tip.x, tip.y, tip.z);
      lineGeo.attributes.position.setXYZ(1, 0, wy, fz);
      lineGeo.attributes.position.needsUpdate = true;
    }
  }

  /** 名牌在 3D 里挂哪儿：看得见就在头顶，看不见就挂在塔外那一层朝着镜头的一面。 */
  const tmp = new THREE.Vector3();
  function tagAnchor(who, camera) {
    const pl = state.places[who];
    if (!pl) return null;
    if (state.open != null && pl.floor !== state.open) return null; // 剖开看别的层时，不在这层的名牌收起来
    if (who === 'owner' && pl.inside && !figs.owner.visible) return tmp.set(pl.at[0], pl.at[1] + 1.7, pl.at[2]).clone(); // 老爹在屋里、立牌没露（没剖开这层）：名牌挂在他站的地方
    if (figs[who].visible) return tmp.set(pl.at[0], pl.at[1] + (kind[who] === 'chibi' ? HEIGHT * 1.45 : STANDEE_H * STANDEE_SCALE[who] * 1.04), pl.at[2]).clone().add(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar((pl.tagSide || 0) * 0.8));
    camera.getWorldPosition(tmp);
    const dir = new THREE.Vector2(tmp.x, tmp.z).normalize();
    const y = pl.at[1] + (pl.walking ? 1.2 : 0) + (who === 'owner' ? -0.6 : who === 'sister' ? 0.5 : 0);
    const r = towerRadius(y) + 0.4;
    const side = who === 'fish' ? 0.28 : who === 'sister' ? -0.28 : 0;
    const a = Math.atan2(dir.y, dir.x) + side;
    return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
  }

  const ray = new THREE.Raycaster();
  /** 点了画面：点中她就回调 onPick(who)。 */
  function pick(ndc, camera) {
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(Object.values(figs).filter((f) => f.visible), true);
    if (hits.length) { let o = hits[0].object; while (o && !o.userData.who) o = o.parent; if (o && onPick) { onPick(o.userData.who); return true; } }
    return false;
  }
  return { group, update, tick, figs, state, tagAnchor, pick, kind, walkers };
}
