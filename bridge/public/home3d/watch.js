// 3D 家：守灯视角（2026-11-06，方案第 4 阶段）。人站在外廊上往外看：朝哪看就走到外廊的那一边，塔不挡着；
// 拖着转、滚轮或两指捏合拉近（望远镜）；键盘 A/D 转、W/S 抬头低头、Q/E 拉近拉远。
// 下面一条写灯归谁、此刻海上有什么，都是接口 events 里那一批，跟她们被告知的是同一件事；点一件，镜头转过去跟着它。
import * as THREE from 'three';
import { WATCH, watchPose, dirOf, aimAt, turnAz, clampFov, clampPitch, watchHeadline } from './logic.js';

const el = (tag, cls, text) => { const e = document.createElement(tag);

 if (cls) e.className = cls; if (text != null) e.textContent = text;

 return e; };

const clear = (e) => { while (e.firstChild) e.firstChild.remove();

 return e; };

const short = (s, n) => { const t = String(s || '');

 return t.length > n ? `${t.slice(0, n)}…` : t; };

/**
 * camera：镜头；canvas：画布（接拖动）；bar：页面下面那一条（#watchBar）；
 * locate(ev)：这件事在场景里哪儿（[x,y,z] 或 null）；nameOf、roomNameOf：名字；openLog()：打开守灯日志。
 */
export function createWatch({ camera, canvas, bar, locate, nameOf, roomNameOf, openLog }) {
  const state = { on: false, az: 180, off: 0, pitch: 2, fov: WATCH.fovWide, focus: '' }; // off：人站的地方比看的方向多转几度（看塔跟前的东西才有）
  const pointers = new Map();
  let pinch = 0;

  const line = el('div', 'wline'), chips = el('div', 'wchips'), tools = el('div', 'wtools');
  const logBtn = el('button', '', '守灯日志'); logBtn.type = 'button'; logBtn.addEventListener('click', openLog);
  const wideBtn = el('button', '', '看全景'); wideBtn.type = 'button'; wideBtn.addEventListener('click', () => { state.focus = ''; state.fov = WATCH.fovWide; state.pitch = 2; syncChips(); });
  tools.append(wideBtn, logBtn);
  bar.append(line, chips, tools);

  let list = [], listKey = null;
  function syncChips() { for (const b of chips.querySelectorAll('button')) b.classList.toggle('on', b.dataset.key === state.focus); }

  function renderChips() {
    clear(chips);

    if (list.length === 0) { chips.append(el('span', 'wnone', '这会儿海上没什么事。'));

 return; }

    for (const ev of list) {
      const b = el('button', '', short(ev.text, 22));
      b.type = 'button'; b.title = ev.text; b.dataset.key = ev.key;

      if (!locate(ev)) b.disabled = true; // 流星、雾笛这种场景里没个实物，写着，转不过去

      b.addEventListener('click', () => { state.focus = state.focus === ev.key ? '' : ev.key; syncChips(); });
      chips.append(b);
    }

    syncChips();
  }

  /** 新数据来了：第一句和此刻海上的事。 */
  function refresh(snap, active) {
    line.textContent = watchHeadline(snap?.outside?.watch, snap?.where, nameOf, roomNameOf);
    const key = active.map((e) => e.key).join(',');
    list = active;

    if (key !== listKey) { listKey = key; renderChips(); }

    if (state.focus && !active.some((e) => e.key === state.focus)) state.focus = '';
  }

  const pos = new THREE.Vector3(), look = new THREE.Vector3();
  function apply() {
    pos.set(...watchPose(state.az + state.off, 0).pos);
    camera.position.copy(pos);
    look.set(...dirOf(state.az, state.pitch)).multiplyScalar(100).add(pos);
    camera.lookAt(look);

    if (Math.abs(camera.fov - state.fov) > 0.01) { camera.fov = state.fov; camera.updateProjectionMatrix(); }
  }

  /** 这一帧：键盘转、跟着选中的那件事转。 */
  function tick(dt, held) {
    const turn = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0), tilt = (held.has('fwd') ? 1 : 0) - (held.has('back') ? 1 : 0), zoom = (held.has('down') ? 1 : 0) - (held.has('up') ? 1 : 0);
    const slow = state.fov / WATCH.fovWide; // 拉近了转得慢，不然一下就转过去了

    if (turn) { state.az = (state.az + turn * 45 * slow * dt + 360) % 360; state.focus = ''; }

    if (tilt) { state.pitch = clampPitch(state.pitch + tilt * 25 * slow * dt); state.focus = ''; }

    if (zoom) state.fov = clampFov(state.fov * Math.exp(zoom * 1.4 * dt));
    if (state.focus) {
      const ev = list.find((e) => e.key === state.focus), at = ev && locate(ev);

      if (at) { const k = Math.min(1, dt * 2.5), a = aimAt(at); state.az = turnAz(state.az, a.az, k); state.off += (a.off - state.off) * k; state.pitch += (a.pitch - state.pitch) * k; state.fov += (a.fov - state.fov) * k; }
    } else state.off *= Math.max(0, 1 - dt * 2.5); // 没盯着塔跟前的东西了，人走回正对着看的那边

    apply();
  }

  function enter() {
    if (state.on) return;

    state.on = true;
    document.body.classList.add('watching');
    bar.classList.add('open');
    apply();
  }

  function exit() {
    if (!state.on) return;

    state.on = false; state.focus = '';
    document.body.classList.remove('watching');
    bar.classList.remove('open');
    pointers.clear();
    camera.fov = WATCH.fovWide; camera.updateProjectionMatrix();
    syncChips();
  }

  // 拖着转、两指捏合：只在守灯时接（平时 OrbitControls 管）
  canvas.addEventListener('pointerdown', (e) => { if (state.on) pointers.set(e.pointerId, [e.clientX, e.clientY]); });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.on || !pointers.has(e.pointerId)) return;

    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);

    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);

      if (pinch > 0) state.fov = clampFov(state.fov * (pinch / d));

      pinch = d;

      return;
    }

    const perPx = state.fov / innerHeight, dx = e.clientX - prev[0], dy = e.clientY - prev[1];

    if (Math.abs(dx) + Math.abs(dy) < 1) return;

    state.az = (state.az - dx * perPx + 360) % 360;
    state.pitch = clampPitch(state.pitch + dy * perPx);

    if (Math.abs(dx) + Math.abs(dy) > 2) state.focus = '';

    syncChips();
  });
  const up = (e) => { pointers.delete(e.pointerId);

 if (pointers.size < 2) pinch = 0; };

  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { if (!state.on) return;

 e.preventDefault(); state.fov = clampFov(state.fov * Math.exp(e.deltaY * 0.0012)); }, { passive: false });

  return { state, enter, exit, tick, refresh, get on() { return state.on; } };
}
