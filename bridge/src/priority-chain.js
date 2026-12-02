// 一条一次只跑一件的任务链，可以让要紧的先跑（2026-10-30 老大：姐姐这边老大私聊插队）。
//
// 姐姐只有一个会话，什么事（群里的、小鲸鱼的、自己醒、老大私聊）都得一件一件来。原来是纯先来后到：老大私聊只能排在
// 当前这件和已经在等的几件后面。这里改成：等着的任务按优先级排（高的在前，同级先来后到），正在跑的那件不打断。
// 老大私聊来了，排在所有「等着的」前面；正在跑的那一回合由调用方另外想办法递话（见 sister.mjs 的 nudgeOwnerWaiting）。
//
// 纯逻辑，不碰文件、不碰网络：时间和日志都可注入，方便测试。
// 用法：const chain = createPriorityChain({ log }); chain.run(async () => {...}, { priority: 10, tag: 'owner' });
// run() 返回的 Promise 在这件任务跑完（不管成败）时 resolve，不会 reject（出错只记日志，跟原来 serial() 一样）。

/**
 * @param {object} [o]
 * @param {(...a:any[])=>void} [o.log]
 * @param {()=>number} [o.now]
 * @param {(e:{tag:string,priority:number,ahead:number,passed:string[]})=>void} [o.onJump] 有任务插到了别人前面（调用方想记日志时用）
 */
export function createPriorityChain({ log = () => {}, now = Date.now, onJump = () => {} } = {}) {
  /** 等着的：{ fn, priority, tag, at, resolve } */
  const waiting = [];
  let current = null;
  const stats = { ran: 0, jumped: 0, lastJumpAt: 0 };

  function pump() {
    if (current || waiting.length === 0) return;

    const job = waiting.shift();

    current = { tag: job.tag, priority: job.priority, startedAt: now() };
    void runJob(job);
  }

  /** 异步开跑（跟原来 chain.then(...) 一样：run() 返回时任务还没开始）；出错只记日志，跑完接着叫下一件。 */
  async function runJob(job) {
    try {
      await Promise.resolve();
      await job.fn();
    } catch (error) {
      log('出错：', error?.message ?? error);
    } finally {
      current = null;
      stats.ran += 1;
      job.resolve();
      pump();
    }
  }

  return {
    /**
     * 排进去。priority 大的先跑，同级先来后到；已经在跑的不打断。
     * @param {()=>Promise<any>|any} fn
     * @param {{priority?:number, tag?:string}} [opts]
     */
    run(fn, { priority = 0, tag = '' } = {}) {
      return new Promise((resolve) => {
        const job = { fn, priority: Number(priority) || 0, tag: String(tag || ''), at: now(), resolve };
        let i = waiting.length;

        while (i > 0 && waiting[i - 1].priority < job.priority) i -= 1;

        const passed = waiting.slice(i).map((w) => w.tag || '·');

        waiting.splice(i, 0, job);

        if (passed.length > 0) {
          stats.jumped += 1;
          stats.lastJumpAt = now();

          try { onJump({ tag: job.tag, priority: job.priority, ahead: i, passed }); } catch { /* 记日志出错不影响排队 */ }
        }

        pump();
      });
    },

    /** 现在有没有一件在跑 */
    running: () => current !== null,
    /** 正在跑的那件：{ tag, priority, startedAt } 或 null */
    current: () => (current ? { ...current } : null),
    /** 等着的有几件 */
    size: () => waiting.length,
    /** 等着的有没有这个 tag 的 */
    hasWaiting: (tag) => waiting.some((w) => w.tag === tag),
    waitingTags: () => waiting.map((w) => w.tag),
    stats: () => ({ ...stats, waiting: waiting.length, running: current !== null })
  };
}
