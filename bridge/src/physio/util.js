// 身体核心和各器官共用的小工具（纯函数）。
export { clamp01, clampTo, r1, r3 } from '../body-common.js';

/** 按半衰期往目标走一段。 */
export const toward = (x, target, dt, halfLife) => (halfLife > 0 ? target + (x - target) * 0.5 ** (dt / halfLife) : target);
/** 一个量按半衰期衰减。 */
export const decay = (x, dt, halfLife) => x * 0.5 ** (dt / halfLife);
/** 半衰期下这一段走掉的比例。 */
export const fracOf = (dt, halfLife) => 1 - 0.5 ** (dt / halfLife);
export const mod = (a, n) => ((a % n) + n) % n;
export const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
/** 今天的次数加一。 */
export const bump = (s, key, n = 1) => { s.count[key] = (s.count[key] || 0) + n; };

/** 平滑的 0～1 坡：x 在 a 以下是 0，b 以上是 1。 */
export const ramp = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a)));

 return t * t * (3 - 2 * t); };
