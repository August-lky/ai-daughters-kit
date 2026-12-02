// 一条消息里很多张图（2026-11-10 老大：一次发十二张，两姐妹都看不到）。姐妹俩共用。
//
// 妹妹是一张接一张取，十二张要一分半以上还没完；姐姐一次最多看三张，后面的没办法再看。
// 这里定两边一样的规矩：一次给 9 张，同时最多处理 4 张，后面的用 from 按序号接着看。
// 同时最多 4 张还因为共用的认字（image-text.js）一个进程最多排 8 张，排满的会被当成「还没认完」，
// 图里疑似指令的那道挡（image-shield.js）认不完的不放行，那是防群友的底线，这里不动，只是别把它排满。

export const VIEW_BATCH = 9; // 一次给她看几张
export const VIEW_CONCURRENCY = 4; // 同时处理几张
export const VIEW_DEADLINE_MS = 150_000; // 工具那头等 180 秒，这边先收口，取到多少给多少

/** 这一次看第几张到第几张。from 从 1 数，填错了按 1 算，超过总数就给最后一批。 */
export function viewPage(total, from, size = VIEW_BATCH) {
  const count = Math.max(0, Number(total) || 0);
  const wanted = Math.floor(Number(from));
  const first = Number.isFinite(wanted) && wanted >= 1 ? wanted - 1 : 0;
  const start = count === 0 ? 0 : Math.min(first, Math.max(0, count - 1));
  const end = Math.min(count, start + size);

  return { total: count, start, end, nextFrom: end < count ? end + 1 : 0 };
}

/** 看了一部分时补的那句话；全看完了是空串。 */
export function pageLine(page, noun = '张') {
  if (page.start === 0 && !page.nextFrom) return '';

  const shown = `这条一共 ${page.total} ${noun}，这次是第 ${page.start + 1}～${page.end} ${noun}`;

  return page.nextFrom ? `${shown}，后面的把 from 填 ${page.nextFrom} 接着看` : shown;
}

/** 同时最多跑 n 个，多的排队。 */
export function createLimiter(n = VIEW_CONCURRENCY) {
  const waiting = [];
  let running = 0;
  const next = () => {
    if (running >= n || waiting.length === 0) return;

    running += 1;
    waiting.shift()();
  };

  return (job) => new Promise((resolve, reject) => {
    waiting.push(() => {
      Promise.resolve().then(job).then(resolve, reject).finally(() => {
        running -= 1;
        next();
      });
    });
    next();
  });
}

/**
 * 按顺序给结果，同时最多跑 limit 个。某一项抛错或到点还没完，这一项用 late(item, i, error) 顶上，别的不受影响。
 * 到点后没开始的不再开始。
 */
export async function mapLimit(items, limit, fn, { deadlineMs = VIEW_DEADLINE_MS, late = () => null } = {}) {
  const list = [...items];
  const done = new Array(list.length).fill(false);
  const out = new Array(list.length).fill(null);
  let cursor = 0;
  let expired = false;
  const worker = async () => {
    while (!expired && cursor < list.length) {
      const i = cursor;
      cursor += 1;

      try { out[i] = await fn(list[i], i); } catch (error) { out[i] = late(list[i], i, error); }

      done[i] = true;
    }
  };
  let timer;
  const clock = new Promise((resolve) => { timer = setTimeout(resolve, deadlineMs); });

  await Promise.race([Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker)), clock]);
  clearTimeout(timer);
  expired = true;

  return list.map((item, i) => (done[i] ? out[i] : late(item, i, null)));
}
