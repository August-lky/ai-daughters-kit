// 2026-12-17 老大「加上」：二姐的桥接停着的那几分钟（scripts/restart-dsh.sh 要停约 5 分钟等 DSH 起来），
// 小房子和老爹私聊里来的话她既收不到、也没进聊天记录，起来后也不补（12-16 一天漏了约 30 句，含三妹那句「饭好啦，鲸鲸快来」）。
//
// 这里只管「哪些是漏掉的」：
//   · seen(key, event)：桥接每收到一条（只认 keys() 里那几处）就记下最后见到的时间和消息号，落盘（重启不丢）；
//   · run()：连上 QQ 以后翻这几处最近 limit 条，挑「比最后见到的晚、连上之前到的、不是她自己发的、maxAgeMs 以内」的，
//     按时间顺序交给 onMissed(key, events)——记聊天记录、递给她是桥接的事。第一次没有底（没见过这处）就只记个底，不补。
// 只记、只读：不发消息，不走 handleIncoming 那一整套（老消息不该再触发激素、拍一拍、主人在家这些）。
import fs from 'node:fs';
import path from 'node:path';

export const CATCHUP_DEFAULTS = Object.freeze({ limit: 40, maxAgeMs: 6 * 3600e3, keepIds: 60, saveEveryMs: 0 }); // 立刻落盘：重启是硬停进程，攒着没写的几条下回会被当成漏掉的重补

const msOf = (e) => Number(e?.time) * 1000 || 0;
const idOf = (e) => String(e?.message_id ?? e?.message_seq ?? '');
const senderOf = (e) => String(e?.sender?.user_id ?? e?.user_id ?? '');

/**
 * file：落盘的小文件；keys()：要补的会话 key（group:群号 / private:号）；fetchHistory(key) → OneBot 消息数组（get_*_msg_history 的 messages）；
 * selfId()：她自己的号；onMissed(key, events) 拿到漏掉的（按时间先后）；now() 可换假的。
 */
export function createCatchup({ file, keys = () => [], fetchHistory, selfId = () => '', onMissed = () => {}, now = Date.now, log = () => {}, opts = {} } = {}) {
  const o = { ...CATCHUP_DEFAULTS, ...opts };
  let book = {};

  try { book = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { book = {}; }

  let dirtyAt = 0;
  let running = null;
  let armed = null; // 连上那一刻的底：{ at, base: { key: 最后见到的时间 } }（连上后先到的新消息不能把底往后推）

  function save(force = false) {
    if (!file) return;
    if (!force && now() - dirtyAt < o.saveEveryMs) return;

    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(book)); dirtyAt = now(); } catch (error) { log(`[补漏] 底没记下：${error?.message ?? error}`); }
  }

  const want = (key) => keys().map(String).includes(String(key));

  /** 记下这处见到的一条（时间用消息自己的时间，没有就用现在）。 */
  function remember(key, at, id) {
    const b = book[key] || { at: 0, ids: [] };

    if (at > b.at) b.at = at;
    if (id && !b.ids.includes(id)) b.ids = [...b.ids, id].slice(-o.keepIds);

    book[key] = b;
  }

  function seen(key, event) {
    if (!want(key)) return;

    remember(String(key), msOf(event) || now(), idOf(event));
    save();
  }

  /** 刚连上 QQ（bot 的 open）就调：记下这一刻和各处最后见到的时间。 */
  function arm() {
    armed = { at: now(), base: Object.fromEntries(Object.entries(book).map(([k, v]) => [k, v.at])) };
  }

  async function runOnce() {
    const startedAt = armed?.at ?? now();
    const base = armed?.base ?? {};
    armed = null;
    const out = {};

    for (const key of keys().map(String)) {
      const b = book[key];
      let list;

      try { list = await fetchHistory(key); } catch (error) { log(`[补漏] ${key} 翻记录没成：${error?.message ?? error}`); continue; }

      const msgs = (Array.isArray(list) ? list : []).filter((m) => msOf(m) > 0).sort((a, b2) => msOf(a) - msOf(b2)).slice(-o.limit);

      if (!b) { // 头一回：只记个底，以前的不算漏
        for (const m of msgs) remember(key, msOf(m), idOf(m));
        if (!book[key]) book[key] = { at: startedAt, ids: [] };
        continue;
      }

      const me = String(selfId() || '');
      const since = base[key] ?? b.at;
      const missed = msgs.filter((m) => msOf(m) >= since && msOf(m) <= startedAt && startedAt - msOf(m) <= o.maxAgeMs
        && !b.ids.includes(idOf(m)) && !(me && senderOf(m) === me));

      for (const m of msgs) remember(key, msOf(m), idOf(m)); // 她自己发的、已经见过的也算见过

      if (missed.length === 0) continue;

      out[key] = missed;

      try { await onMissed(key, missed); } catch (error) { log(`[补漏] ${key} 补的时候出错：${error?.message ?? error}`); }
    }

    save(true);

    return out;
  }

  /** 连上 QQ 以后调一次（同时只跑一个）。返回 { key: [漏掉的] }。 */
  function run() {
    running ||= runOnce().finally(() => { running = null; });

    return running;
  }

  return { seen, arm, run, flush: () => save(true), book: () => book };
}

/** 补回来的几句 → 递给她的一段话（时间是北京时间 HH:MM）。where：小房子 / 老爹私聊 这种叫法。 */
export function catchupNote(where, lines, { skewMs = 0 } = {}) {
  const hm = (ms) => new Date(ms - skewMs + 8 * 3600e3).toISOString().slice(11, 16);
  const body = lines.map((l) => `- ${hm(l.at)} ${l.who}：${String(l.text).slice(0, 200)}`).join('\n');

  return `你这边断了一会儿（程序重启），那几分钟${where}里说的这些你没收到，现在补给你，回不回、怎么回你自己定：\n${body}`;
}
