// 3D 家：键盘走动镜头（2026-11-05 老大要的）。W/S 前后、A/D 左右（贴着地面平移，不跟着抬头低头），
// Q/E 或 Shift/空格 下上；鼠标照旧转。输入框、下拉框、可编辑的地方有焦点时不吃按键；手机没有键盘，触控不受影响。

/** 键 → 动作。 */
export const MOVE_KEYS = Object.freeze({ w: 'fwd', s: 'back', a: 'left', d: 'right', q: 'down', e: 'up', ' ': 'up', shift: 'down', arrowup: 'fwd', arrowdown: 'back', arrowleft: 'left', arrowright: 'right' });

/** 这个按键事件的目标是不是在打字（输入框、文本框、下拉框、可编辑的元素）。 */
export function isTypingTarget(el) {
  if (!el) return false;
  const tag = String(el.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

/** 键盘事件 → 动作名（不认得就空）。 */
export const actionOf = (key) => MOVE_KEYS[String(key || '').toLowerCase()] || '';

/**
 * 按着的这些动作，这一帧镜头挪多少：[dx, dy, dz]（米）。
 * forward：镜头朝哪（[x, z]，只看水平）；dist：镜头离看着的点多远（越远走得越快）；dt：这一帧几秒。
 */
export function moveDelta(held, forward, dist, dt) {
  const has = (a) => held.has(a);
  let [fx, fz] = forward;
  const len = Math.hypot(fx, fz) || 1;
  fx /= len; fz /= len;
  const rx = -fz, rz = fx; // 右手边（俯视顺时针转 90°）
  const f = (has('fwd') ? 1 : 0) - (has('back') ? 1 : 0), r = (has('right') ? 1 : 0) - (has('left') ? 1 : 0), u = (has('up') ? 1 : 0) - (has('down') ? 1 : 0);
  const speed = Math.max(3, Math.min(60, dist * 0.9)) * dt;
  const k = f && r ? Math.SQRT1_2 : 1;
  const round = (v) => Math.round(v * 1e4) / 1e4;
  return [round((fx * f + rx * r) * k * speed), round(u * speed * 0.7), round((fz * f + rz * r) * k * speed)];
}

/**
 * 手机的摇杆（2026-11-06 手机版）：stick [右, 下]（-1～1，往上推 y 是负的），这一帧镜头挪多少。走的快慢跟键盘一样，推得浅走得慢。
 */
export function stickMove(stick, forward, dist, dt) {
  const [sx, sy] = stick;
  const mag = Math.min(1, Math.hypot(sx, sy));
  if (mag < 0.08) return [0, 0, 0];
  const k = mag / (Math.hypot(sx, sy) || 1);
  let [fx, fz] = forward;
  const len = Math.hypot(fx, fz) || 1;
  fx /= len; fz /= len;
  const speed = Math.max(3, Math.min(60, dist * 0.9)) * dt, round = (v) => Math.round(v * 1e4) / 1e4;
  return [round((fx * -sy + -fz * sx) * k * speed), 0, round((fz * -sy + fx * sx) * k * speed)];
}

/** 摇杆挂到元素上（里面第一个子元素是小圆点）：返回 [x, y]，手指松开回 0。 */
export function attachStick(host) {
  const v = [0, 0], knob = host.firstElementChild;
  let id = null;
  const set = (x, y) => { v[0] = x; v[1] = y; knob.style.transform = `translate(${x * 26}px,${y * 26}px)`; };
  const follow = (e) => {
    const r = host.getBoundingClientRect(), R = r.width / 2;
    const x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R, m = Math.hypot(x, y);
    set(m > 1 ? x / m : x, m > 1 ? y / m : y);
  };
  host.addEventListener('pointerdown', (e) => { id = e.pointerId; host.setPointerCapture(id); follow(e); e.preventDefault(); });
  host.addEventListener('pointermove', (e) => { if (e.pointerId === id) follow(e); });
  const end = (e) => { if (e.pointerId === id) { id = null; set(0, 0); } };
  host.addEventListener('pointerup', end);
  host.addEventListener('pointercancel', end);
  return v;
}

/** 挂到页面上：返回按着的动作集合（窗口失焦时清空，免得松手没收到一直走）。 */
export function attachKeys(target = window) {
  const held = new Set();
  target.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
    const a = actionOf(e.key);
    if (!a) return;
    held.add(a);
    if (e.key === ' ' || e.key.startsWith('Arrow')) e.preventDefault(); // 空格、方向键别滚页面
  });
  target.addEventListener('keyup', (e) => { const a = actionOf(e.key); if (a) held.delete(a); if (e.key === 'Shift') held.delete('down'); });
  target.addEventListener('blur', () => held.clear());
  return held;
}
