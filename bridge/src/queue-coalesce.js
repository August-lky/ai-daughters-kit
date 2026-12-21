// 2026-12-03：DSH 断线期间攒下的「补投」队列，同一个会话里的多次唤醒并成一次。
//
// 为什么：DSH 不可用时，每次唤醒都单独存一条（deliverPromptNow 的 !dshReady 分支）。
// DSH 一恢复，flushQueue 把它们一条接一条投出去——12-03 妹妹私聊会话一口气补了 20 条，
// 她正忙，DSH 全排进会话队列；之后每回合只取最老的一条、新的又排到队尾，
// 她一直在回二十多分钟前的旧唤醒（界面上「17 条排队消息」、每回合 1 秒就结束）。
//
// 唤醒正文本来就在投递那一刻按最新状态重建（deliverPromptNow 里的 buildWakePromptV2），
// 所以多次唤醒并成一次不丢东西：原因取最后一次，附言（妈妈留言、抖音通知等）按段去重后全带上。
// 不是唤醒的条目（静默提示、带图的转发等）原样保留、顺序不变。

/** 把附言按空行分段，去掉重复段；后来的版本排在后面（状态句以最新的为准，旧的同句不重复）。 */
export function mergeWakePrefixes(prefixes) {
  const seen = new Set();
  const out = [];

  for (const prefix of prefixes) {
    for (const para of String(prefix || '').split(/\n{2,}/)) {
      const p = para.trim();

      if (!p || seen.has(p)) continue;

      seen.add(p);
      out.push(p);
    }
  }

  return out.join('\n\n');
}

/**
 * items：flushQueue 里一个会话的待补投条目（{ promptText, farewell, silent, media, wakeReason, wakePrefix }）。
 * 返回 { items, merged }：merged 是被并掉的唤醒条数（0 表示没动）。
 * 并好的那条放在最后一次唤醒原来的位置。
 */
export function coalesceQueuedWakes(items) {
  const list = Array.isArray(items) ? items : [];
  const wakeIdx = [];

  for (const [i, it] of list.entries()) { if (it?.wakeReason) wakeIdx.push(i); }

  if (wakeIdx.length <= 1) return { items: [...list], merged: 0 };

  const combined = combineWakes(wakeIdx.map((i) => list[i]));
  const lastIdx = wakeIdx.at(-1);
  const dropped = new Set(wakeIdx.slice(0, -1));
  const out = list.flatMap((it, i) => {
    if (dropped.has(i)) return [];

    return [i === lastIdx ? combined : it];
  });

  return { items: out, merged: wakeIdx.length - 1 };
}

/** 几次唤醒合成一条：其余字段取最后一次，图片去重合并，有一次要告别就告别，全都静默才静默，附言按段合并。 */
function combineWakes(wakes) {
  return {
    ...wakes.at(-1),
    farewell: wakes.some((w) => Boolean(w.farewell)),
    silent: wakes.every((w) => Boolean(w.silent)),
    media: mergeMedia(wakes),
    wakePrefix: mergeWakePrefixes(wakes.map((w) => w.wakePrefix)),
  };
}

function mergeMedia(wakes) {
  const seen = new Set();
  const media = [];

  for (const m of wakes.flatMap((w) => w.media ?? [])) {
    const k = typeof m === 'string' ? m : JSON.stringify(m);

    if (seen.has(k)) continue;

    seen.add(k);
    media.push(m);
  }

  return media;
}
