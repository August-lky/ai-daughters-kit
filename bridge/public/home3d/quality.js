// 3D 家：画质档位（2026-11-06 手机版）。手机先从中档起；连着几秒掉帧就降一档，不往回升，免得来回抖。纯计算，scripts/test-home3d.mjs 测。
// 目标（方案第 4 节）：普通笔记本 60 帧，手机 30 帧。降到最低还是太卡，就提示去 2D 的家。

export const LEVELS = Object.freeze([
  Object.freeze({ ratio: 2, shadow: 4096, name: '高' }),
  Object.freeze({ ratio: 1.5, shadow: 2048, name: '中' }),
  Object.freeze({ ratio: 1, shadow: 0, name: '低' }),
  Object.freeze({ ratio: 0.75, shadow: 0, name: '最低' })
]);
export const WINDOW_S = 4; // 看几秒的平均帧率

export const startLevel = (phone) => (phone ? 1 : 0);
/** 这段时间平均 fps 帧，下一档是几。 */
export const nextLevel = (level, fps, phone) => (fps < (phone ? 24 : 28) && level < LEVELS.length - 1 ? level + 1 : level);
/** 最低档还带不动：该提示去 2D 的家了。 */
export const tooSlow = (level, fps) => level >= LEVELS.length - 1 && fps < 14;

/**
 * 看着帧率调档：tick(dt) 每帧调一次；apply(level) 换档，onTooSlow() 最低档也带不动（只叫一回）。
 * skip()：这帧不算（页面刚回来、在测帧率）。
 */
export function createGovernor({ phone, apply, onTooSlow }) {
  const state = { level: startLevel(phone), warned: false };
  let frames = 0, secs = 0, warm = 3; // 刚打开加载东西那几秒不算
  apply(state.level);
  function tick(dt) {
    if (warm > 0) { warm -= dt;

 return; }

    frames++; secs += dt;

    if (secs < WINDOW_S) return;

    const fps = frames / secs;
    frames = 0; secs = 0;
    const lv = nextLevel(state.level, fps, phone);

    if (lv !== state.level) { state.level = lv; apply(lv); warm = 1;

 return; }

    if (!state.warned && tooSlow(lv, fps)) { state.warned = true; onTooSlow(); }
  }

  const skip = () => { frames = 0; secs = 0; warm = 1; };

  return { tick, skip, state };
}
