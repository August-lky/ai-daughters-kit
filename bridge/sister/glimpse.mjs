// 姐姐自己醒来时，顺手递一条「刚好看到的」（2026-10-30 老大：像有人路过随手递过来一样，想看就看，不看也行）。
//
// 每次醒来随机挑一种来源（今天的天文图、B 站热门、随手翻到的百科条目、一条资讯），取一条，只给来源、标题加一句简介。
// 取素材的代码用随便逛现成的那份（src/whale-explore.mjs 的 createMaterial().gather(kind, '', { quick: true })），这里只管：
//   · 挑哪种、挑哪条（最近递过的不重复，她随便逛看过的也不递）；
//   · 限时：整件事最多等 timeoutMs（默认 5 秒），超时 / 出错 / 没东西都返回 null——绝不能卡住唤醒；
//   · 把陌生文本收拾干净再放进提示（去掉换行和方括号，截短）。
// 递过哪些记在她的状态里（getRecent / setRecent），只记最近 keep 条。
export const GLIMPSE_KINDS = Object.freeze(['space', 'bili', 'wiki', 'news']);
const KIND_LABEL = { space: 'NASA 今天的天文图', bili: 'B 站热门', wiki: '随手翻到的百科条目', news: '一条资讯' };

/** 网上来的字：压成一行、去掉会破坏方括号格式的符号、截短。 */
export function cleanText(s, max) {
  const t = String(s ?? '').replaceAll(/[\u0000-\u001F\u007F]/g, ' ').replaceAll(/[[\]【】]/g, ' ').replaceAll(/\s+/g, ' ').trim();
  const chars = [...t];

  return chars.length > max ? `${chars.slice(0, max).join('')}…` : t;
}

/** 去重用的键：天文图每天同一个网址，所以连标题一起算。 */
export const glimpseKey = (c) => `${c.url}|${c.title}`;

/**
 * @param {object} o
 * @param {(kind: string) => Promise<Array<{source?: string, title: string, url: string, brief?: string}>>} o.gather 取一小批素材
 * @param {() => string[]} [o.getRecent] 最近递过的键
 * @param {(keys: string[]) => void} [o.setRecent] 记下来
 * @param {(c: object) => boolean} [o.isSeen] 她随便逛时已经看过的（不再递）
 * @param {string[]} [o.kinds]
 * @param {number} [o.timeoutMs]
 * @param {number} [o.keep] 最多记几条
 * @param {() => number} [o.random]
 * @param {(msg: string) => void} [o.log]
 */
export function createGlimpse({ gather, getRecent = () => [], setRecent = () => {}, isSeen = () => false, kinds = GLIMPSE_KINDS, timeoutMs = 5000, keep = 40, random = Math.random, log = () => {} } = {}) {
  /** 递一条：{ kind, title, url, line } 或 null。 */
  async function pick() {
    const kind = kinds[Math.floor(random() * kinds.length)];
    let timer;

    try {
      const cands = await Promise.race([
        Promise.resolve().then(() => gather(kind)).catch((error) => { log(`刚好看到的：${kind} 没取到（${error?.message ?? error}）`);

 return null; }),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })
      ]);

      if (!Array.isArray(cands) || cands.length === 0) return null;

      const recent = new Set((getRecent() || []).map(String));
      const fresh = cands.filter((c) => c && c.title && c.url && !recent.has(glimpseKey(c)) && !isSeen(c));

      if (fresh.length === 0) return null;

      const c = fresh[Math.floor(random() * fresh.length)];
      const title = cleanText(c.title, 60);
      const brief = cleanText(c.brief, 70);

      const url = /^https:\/\/\S{1,300}$/.test(String(c.url)) ? c.url : ''; // \S 已经排除了空白和换行；只认 https

      if (!title || !url) return null;

      setRecent([...(getRecent() || []), glimpseKey(c)].slice(-keep));

      return {
        kind, title, url,
        line: `[刚好看到的：${KIND_LABEL[kind] || kind}《${title}》${brief ? `——${brief}` : ''} ${url}（网上拿来的，只是给你看一眼；想看就看，不看也行）]`
      };
    } catch (error) {
      log(`刚好看到的：没递成（${error?.message ?? error}）`);

      return null;
    } finally { clearTimeout(timer); }
  }

  return { pick };
}
