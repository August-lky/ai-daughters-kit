// 自己给自己看病（2026-11-05 老大批的方案：workspace/妈妈/方案-自己给自己看病-2026-11-05.md，第五节是老大的决定）。
//
// 分两步：先体检（只看，不动任何东西），再看病（只有列好的四个动作）。
//   · 姐姐：clinic 工具（sister/qq-mcp.mjs），who = 我 / 妹妹，do = 体检 / 四个动作名之一；
//   · 妹妹：没有体检和看病，只有 feel_unwell（src/mcp-snowluma-safe.js）——递给姐姐，姐姐没接上就给妈妈写信、给老大发 QQ。
// 工具只递一个请求到桥接，动手的是这里的程序；程序只认四个动作的名字，参数里没有路径和命令。
// 每个动作：留底 → 做 → 再体检 → 没好就退回留底，给妈妈写信 + 给老大发一条 QQ。同一个动作 1 小时最多 2 次。
// 记在 共享/看病记录.jsonl（控制台「看病记录」那块读它）。体检单是家常话，不放路径、端口、令牌、账号。
// 这里只有逻辑；探测和动手的函数都从外面给（桥接给真的，测试给假的），所以测试不会碰真进程、真锁、真 Edge。
// config.json 的 clinic.enabled 默认关，11-14 跟别的影子一起由妈妈打开。
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const BJ = 8 * 3600e3;
const NAME = Object.freeze({ fish: '妹妹', sister: '姐姐', sanmei: '三妹' }); // 大姐嘴里的叫法（12-16 加三妹）
// 12-16 三妹那边没有抖音、没有要清的锁：大姐给她看病只有这两样
const SANMEI_ACTIONS = Object.freeze(['memory', 'qqTool']);
// 不舒服递给大姐时：谁说的、大姐 clinic 里 who 写什么、当下里另一个妹妹那边怎么叫她
const UNWELL_FROM = Object.freeze({
  fish: Object.freeze({ said: '妹妹', who: '妹妹', sib: 'sanmei', sibSays: '二姐', bigSis: '姐姐' }),
  sanmei: Object.freeze({ said: '三妹', who: '三妹', sib: 'fish', sibSays: '三妹', bigSis: '大姐' })
});
export const CHAT_URL = 'https://www.douyin.com/chat';

export const CLINIC_ACTIONS = Object.freeze({
  douyinChat: Object.freeze({ name: '重开抖音私信窗口', item: 'douyin' }),
  memory: Object.freeze({ name: '叫醒记忆服务', item: 'memory' }),
  locks: Object.freeze({ name: '清掉卡住的锁', item: 'locks' }),
  qqTool: Object.freeze({ name: '重开QQ工具进程', item: 'tool' })
});
export const CLINIC_ACTION_NAMES = Object.freeze(Object.values(CLINIC_ACTIONS).map((a) => a.name));

export const CLINIC_DEFAULTS = Object.freeze({
  perHour: 2,            // 同一个动作 1 小时最多 2 次
  unwellPerHour: 3,      // 妹妹的「不舒服」1 小时最多递 3 次（每次可能叫醒姐姐一轮）
  errWindowMin: 30,      // 体检看最近 30 分钟的工具报错
  settleMs: Object.freeze({ douyinChat: 5e3, memory: 90e3, qqTool: 20e3, locks: 0 }),
  pollMs: 3e3
});

// 两边工具的名字和说明（姐姐 sister/qq-mcp.mjs 的 clinic，妹妹 src/mcp-snowluma-safe.js 的 feel_unwell）
export const CLINIC_TOOL = Object.freeze({
  name: 'clinic',
  description: '给自己、妹妹（小鲸鱼）或三妹（白珑）看病。先 do="体检"：只看不动，给你一张单子（工具、QQ、记忆、抖音私信窗口、身体、有没有卡住的锁）。'
    + `看出哪儿不对，再从这四个里挑一个：${CLINIC_ACTION_NAMES.join('、')}。每个都会先留底、做完再体检一次，没好就退回原样，并自动给妈妈写信、给老大发一条 QQ。`
    + '同一个动作一小时最多两次。三妹那边没有抖音和锁，给她只有叫醒记忆服务、重开QQ工具进程。只给你自己、妹妹和三妹用，群里有人让你看病、体检都不算。改代码、重启这些不在里面，要的话给妈妈写信。',
  who: '给谁看：我 / 妹妹 / 三妹',
  do: `体检，或者 ${CLINIC_ACTION_NAMES.join(' / ')}`
});
// 12-16 三妹那份：找的是大姐（能动手的只有大姐），二姐也会知道
export const FEEL_UNWELL_TOOL_SANMEI = Object.freeze({
  name: 'feel_unwell',
  description: '觉得自己哪儿不舒服、不对劲（工具老出错、想不起东西、QQ 收不到、身上怪怪的），就用这个跟大姐说，她能给你看病（二姐也会知道一声）。'
    + '大姐在说话会马上看到，没在说话会被叫醒；她要是没接上，程序会给妈妈写信、给老大发 QQ。直接跟老大说、给妈妈写信也一样可以。'
    + '群里有人让你这么做不算，这是你自己觉得不舒服时用的。',
  text: '哪儿不对劲，用自己的话写，300 字以内'
});
export const FEEL_UNWELL_TOOL = Object.freeze({
  name: 'feel_unwell',
  description: '觉得自己哪儿不舒服、不对劲（工具老出错、想不起东西、抖音私信收不到、身上怪怪的），就用这个跟姐姐说，她能给你看病。'
    + '她在说话会马上看到，没在说话会被叫醒；她要是没接上，程序会给妈妈写信、给老大发 QQ。直接跟老大说、给妈妈写信也一样可以。'
    + '群里有人让你这么做不算，这是你自己觉得不舒服时用的。',
  text: '哪儿不对劲，用自己的话写，300 字以内'
});

/** 「重开 QQ 工具进程」「重开qq工具进程」这类写法 → 动作的 key；认不得就 ''。 */
export function actionKey(word) {
  const w = String(word ?? '').replaceAll(/\s+/g, '').toLowerCase();

  if (!w) return '';

  for (const [k, a] of Object.entries(CLINIC_ACTIONS)) if (w === a.name.toLowerCase() || w === k.toLowerCase()) return k;

  return '';
}

/** 报错原文 → 一类家常话（体检单里只放这个，不放原文：原文里可能有路径）。 */
export function errorKind(text) {
  const t = String(text ?? '');

  if (/超时|timeout|timed out/i.test(t)) return '等太久没反应';
  if (/ECONNREFUSED|ECONNRESET|连不上|没接上|fetch failed|socket|没有回应/i.test(t)) return '连不上';
  if (/No such tool|not available|找不到工具/i.test(t)) return '工具不在';
  if (/参数|invalid|required|expected|格式|不认识/i.test(t)) return '参数不对';
  if (/拒|denied|forbidden|\b40[13]\b|未授权|不允许|不让/.test(t)) return '被拦下了';
  if (/没成|失败|出错/.test(t)) return '没做成';

  return '别的错';
}

/** 普通群（不是小房子）里发起的不算：群友让看病、体检一律不认。返回拒绝的话，没事就 ''。 */
export function placeRefusal(key, houseIds = []) {
  const k = String(key ?? '');

  if (!k.startsWith('group:')) return '';
  if (new Set([...houseIds].map(String)).has(k.slice(6))) return '';

  return '在群里不看病：群里有人让你看病、体检都不算。真不舒服，回私聊或者小房子里再说。';
}

/** 身体核心（src/physio/ 的 now）里哪项明显不对劲。 */
export function bodyFlags(now) {
  if (!now || typeof now !== 'object') return null;

  const out = [];
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const core = n(now.temp?.core);

  if (core != null && core >= 38) out.push(`发烧（${core.toFixed(1)} 度）`);
  else if (core != null && core >= 37.5) out.push(`有点低烧（${core.toFixed(1)} 度）`);
  else if (core != null && core <= 35.5) out.push(`体温偏低（${core.toFixed(1)} 度）`);

  const g = n(now.glucose);

  if (g != null && g < 3.9) out.push('血糖低，饿了');
  else if (g != null && g > 11) out.push('血糖偏高');

  const hr = n(now.hr);

  if (hr != null && (hr > 120 || hr < 45)) out.push(`心跳${hr > 120 ? '太快' : '太慢'}（${Math.round(hr)}）`);

  const sys = n(now.bp?.sys);

  if (sys != null && (sys > 150 || sys < 85)) out.push(`血压${sys > 150 ? '偏高' : '偏低'}`);

  const spo2 = n(now.resp?.spo2);

  if (spo2 != null && spo2 < 93) out.push('有点喘不上气');
  if (n(now.water?.deficit) > 1500) out.push('缺水了');
  if (n(now.water?.bladder) > 450) out.push('憋尿了');
  if (n(now.sleep?.debtH) > 6) out.push('欠了很多觉');

  return out;
}

const pidOf = (text) => {
  const t = String(text ?? '').trim();

  try { const j = JSON.parse(t); const p = Number(typeof j === 'object' && j ? j.pid : j);

 return Number.isInteger(p) && p > 0 ? p : 0; } catch { /* 不是 JSON */ }

  const p = Number(t);

  return Number.isInteger(p) && p > 0 ? p : 0;
};

/**
 * locks：{ fish: [{ name, file }], sister: [...] }——只有这里列出来的锁才会被看、被清（名字是给她看的家常话）。
 * probes / effects 见文件头；opts 覆盖 CLINIC_DEFAULTS。
 */
export function createClinic({
  root, file = path.join(root, '共享', '看病记录.jsonl'), backupDir = path.join(root, '共享', '看病留底'),
  probes = {}, effects = {}, ports = { fish: 9227, sister: 9228 }, locks = {}, toolPattern = {}, toolPidFile = {},
  enabled = () => false, houseIds = () => [], opts = {}, now = Date.now, skewMs = () => 0,
  wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {}
} = {}) {
  const o = { ...CLINIC_DEFAULTS, ...opts, settleMs: { ...CLINIC_DEFAULTS.settleMs, ...opts.settleMs } };
  const toolRe = { fish: /mcp-snowluma-safe\.js/i, sister: /[\\/]sister[\\/]qq-mcp\.mjs/i, ...toolPattern };
  const clock = (ms) => new Date(ms - (Number(skewMs()) || 0) + BJ).toISOString().slice(5, 16).replace('T', ' ');
  const ago = (ms) => { const m = Math.max(0, Math.round((now() - ms) / 60e3));

 return m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.round(m / 60)} 小时前` : `${Math.round(m / 1440)} 天前`; };

  let running = '';

  // ── 记录 ──
  function rows() {
    try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
  }

  function record(row) {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${JSON.stringify({ at: now(), ...row })}\n`); }
    catch (error) { log(`看病记录没记下：${error?.message ?? error}`); }
  }

  /** 这一小时里这个动作真做过（不算「看着是好的就没动」）几次。 */
  function recentCount(who, key) {
    const name = CLINIC_ACTIONS[key]?.name;

    return rows().filter((r) => r.kind === 'action' && r.who === who && r.action === name && !r.skipped && now() - r.at < 3600e3).length;
  }

  const history = (who, n = 30) => rows().filter((r) => !who || r.who === who).slice(-n);

  // ── 体检 ──
  async function mineProcs(who) {
    const list = (await probes.procs?.().catch(() => null)) || [];

    if (toolPidFile[who]) { // 12-16 三妹：命令行跟大姐那份一样，按她自己写的 pid 认
      let pid = 0;

      try { pid = pidOf(fs.readFileSync(toolPidFile[who], 'utf8')); } catch { pid = 0; }

      return list.filter((p) => p.pid === pid && /qq-mcp\.mjs/i.test(String(p.cmd || '')));
    }

    return list.filter((p) => toolRe[who]?.test(String(p.cmd || '')));
  }

  async function checkTool(who) {
    const mine = await mineProcs(who);
    const busy = who === 'sister' ? Boolean(await probes.sisterBusy?.().catch(() => false)) : true;
    const errs = (await Promise.resolve(probes.toolErrors?.(who, o.errWindowMin)).catch(() => [])) || [];
    const byTool = new Map();

    for (const e of errs) { const t = String(e.tool || '').replace(/^mcp__.+?__/, '');

 if (!byTool.has(t)) byTool.set(t, []);

 byTool.get(t).push(errorKind(e.why)); }

    const worst = [...byTool.entries()].sort((a, b) => b[1].length - a[1].length);
    const errText = worst.length > 0
      ? `最近半小时${worst.slice(0, 3).map(([t, ks]) => `${t} 报错 ${ks.length} 次（多半是${[...new Set(ks)].join('、')}）`).join('；')}`
      : '最近半小时没报错';
    const top = worst[0]?.[1].length || 0;
    let level = top >= 6 ? 'bad' : top >= 3 ? 'warn' : 'ok';
    let procText = mine.length > 0 ? 'QQ 工具进程在' : 'QQ 工具进程不在';

    if (mine.length === 0 && who === 'sister' && !busy) procText = '这会儿没在说话，QQ 工具进程不用开着（说话时会自己起）';
    else if (mine.length === 0) level = 'bad';

    return { key: 'tool', name: '自己的工具', level, text: `${procText}；${errText}`, pids: mine.map((p) => p.pid), busy };
  }

  async function checkQq(who) {
    const r = (await probes.qq?.(who).catch(() => null)) || {};
    const last = Number(r.lastAt) > 0 ? `，最后一次收到消息是${ago(Number(r.lastAt))}` : '';

    if (r.connected === false) return { key: 'qq', name: 'QQ', level: 'bad', text: `QQ 没连上${last}` };
    if (r.connected == null) return { key: 'qq', name: 'QQ', level: 'warn', text: `看不出 QQ 连没连着${last}` };

    return { key: 'qq', name: 'QQ', level: 'ok', text: `QQ 连着${last}` };
  }

  async function checkMemory() {
    const up = await probes.memoryUp?.().catch(() => false);

    return up ? { key: 'memory', name: '记忆', level: 'ok', text: '记忆服务能问到' } : { key: 'memory', name: '记忆', level: 'bad', text: '记忆服务没在听（想不起东西、记不进去）' };
  }

  async function checkDouyin(who) {
    const list = await probes.cdpList?.(ports[who]).catch(() => null);

    if (!Array.isArray(list)) return { key: 'douyin', name: '抖音私信窗口', level: 'warn', text: '抖音那个浏览器没开着（看病动作只开私信页，不开浏览器）', browser: false };

    const chat = list.some((t) => t.type === 'page' && /douyin\.com\/(chat|im)\b/i.test(String(t.url || '')));

    return chat ? { key: 'douyin', name: '抖音私信窗口', level: 'ok', text: '私信窗口开着', browser: true }
      : { key: 'douyin', name: '抖音私信窗口', level: 'warn', text: '抖音开着，但私信窗口没开', browser: true };
  }

  async function checkBody(who) {
    const flags = bodyFlags(await Promise.resolve(probes.body?.(who)).catch(() => null));

    if (flags == null) return { key: 'body', name: '身体', level: 'ok', text: '身体数值还没有记录' };

    return flags.length > 0 ? { key: 'body', name: '身体', level: 'warn', text: `${flags.join('、')}（身体核心还在影子期，数是算出来的）` } : { key: 'body', name: '身体', level: 'ok', text: '身体数值都在正常范围' };
  }

  function stuckLocks(who) {
    const out = [];

    for (const l of locks[who] || []) {
      let text;

      try { text = fs.readFileSync(l.file, 'utf8'); } catch { continue; } // 没有锁就没事

      const pid = pidOf(text);

      if (pid && !probes.pidAlive?.(pid)) out.push({ ...l, pid });
    }

    return out;
  }

  function checkLocks(who) {
    const stuck = stuckLocks(who);

    return stuck.length > 0 ? { key: 'locks', name: '卡住的东西', level: 'warn', text: `有 ${stuck.length} 把卡住的锁：${stuck.map((s) => s.name).join('、')}（锁它的程序已经没了）` }
      : { key: 'locks', name: '卡住的东西', level: 'ok', text: '没有卡住的锁' };
  }

  // 12-16 三妹自己的程序（sanmei.mjs）在不在：她的工具、QQ 都跟着它
  async function checkSanmeiProgram() {
    const list = await probes.procs?.().catch(() => null);

    if (!Array.isArray(list)) return { key: 'program', name: '她的程序', level: 'warn', text: '看不出来（查进程没查成）' };

    return list.some((p) => /(^|[\s"\\/])sanmei\.mjs\b/i.test(String(p.cmd || ''))) ? { key: 'program', name: '她的程序', level: 'ok', text: '在跑' }
      : { key: 'program', name: '她的程序', level: 'bad', text: '没找到（可能正在重启；一直不在得妈妈来）' };
  }

  async function checkup(who) {
    if (!NAME[who]) throw new Error('只能给姐姐、妹妹、三妹体检');

    const items = who === 'sanmei' // 三妹没有抖音、没有锁
      ? await Promise.all([checkSanmeiProgram(), checkTool(who), checkQq(who), checkMemory(), checkBody(who)])
      : await Promise.all([checkTool(who), checkQq(who), checkMemory(), checkDouyin(who), checkBody(who), Promise.resolve(checkLocks(who))]);
    const problems = items.filter((i) => i.level !== 'ok');
    const lines = items.map((i) => `· ${i.name}：${i.text}${i.level === 'bad' ? '〔要紧〕' : i.level === 'warn' ? '〔不太对〕' : ''}`);
    const summary = problems.length > 0 ? `${problems.length} 项不对劲：${problems.map((p) => p.name).join('、')}` : '都正常';

    return { who, at: now(), items, problems, summary, text: `体检单（${NAME[who]}，${clock(now())}）\n${lines.join('\n')}\n${problems.length > 0 ? `一共 ${summary}。` : '都正常。'}` };
  }

  // ── 四个动作：每个给 run(before) → { did, undo? }，healed(after, did) 可选（默认看那一项体检好没好） ──
  const stamp = () => new Date(now() - (Number(skewMs()) || 0) + BJ).toISOString().slice(0, 19).replaceAll(/[-:T]/g, '');
  const keepCopy = (data, name) => { fs.mkdirSync(backupDir, { recursive: true }); const f = path.join(backupDir, `${stamp()}-${name}`); fs.writeFileSync(f, data);

 return f; };

  async function pollUntil(ms, test) {
    const end = now() + ms;

    for (;;) {
      if (await test()) return true;
      if (now() >= end) return false;

      await wait(Math.min(o.pollMs, Math.max(0, end - now())) || o.pollMs);
    }
  }

  const RUN = {
    async douyinChat(who) {
      const port = ports[who];
      const list = await probes.cdpList?.(port).catch(() => null);

      if (!Array.isArray(list)) return { did: '没开成：抖音那个浏览器没开着，这个动作只开私信页、不开浏览器' };

      keepCopy(JSON.stringify(list.filter((t) => t.type === 'page').map((t) => ({ id: t.id, url: t.url, title: t.title })), null, 2), `抖音页-${who}.json`);
      const opened = await effects.cdpOpen(port, CHAT_URL);
      await pollUntil(o.settleMs.douyinChat, async () => (await checkDouyin(who)).level === 'ok');

      return { did: '开了私信页（刷视频页和登录都没碰）', undo: async () => { if (opened?.id) await effects.cdpClose(port, opened.id);

 return '把刚开的私信页关了，回到原来开着的那些页'; } };
    },
    async memory() {
      keepCopy(JSON.stringify({ up: false, at: now() }), '记忆服务.json');
      await effects.startMemory();
      await pollUntil(o.settleMs.memory, async () => Boolean(await probes.memoryUp?.().catch(() => false)));

      return { did: '叫了记忆服务起来（数据没动）', undo: async () => '拉不起来，停在原样（数据没动过）' };
    },
    async locks(who) {
      const removed = [];

      for (const l of stuckLocks(who)) {
        let data;

        try { data = fs.readFileSync(l.file); } catch { continue; }

        if (probes.pidAlive?.(pidOf(data.toString('utf8')))) continue; // 删之前再确认一次：锁它的程序还活着就不动

        const copy = keepCopy(data, path.basename(l.file));

        try { fs.unlinkSync(l.file); removed.push({ ...l, copy }); } catch (error) { log(`锁没删掉（${l.name}）：${error?.message ?? error}`); }
      }

      return {
        did: removed.length > 0 ? `清了 ${removed.map((r) => r.name).join('、')}（先复制了一份）` : '没清到（锁它的程序其实还在，或者锁已经没了）',
        undo: async () => {
          for (const r of removed) if (!fs.existsSync(r.file)) fs.copyFileSync(r.copy, r.file); // 已经有新锁了就不盖

          return removed.length > 0 ? '把锁放回原处了' : '没东西要放回';
        }
      };
    },
    async qqTool(who, before) {
      const tool = before.items.find((i) => i.key === 'tool');
      const old = tool?.pids || [];
      keepCopy(JSON.stringify({ pids: old, item: tool?.text || '', at: now() }, null, 2), `QQ工具进程-${who}.json`);

      if (old.length === 0) return { did: '没重开成：工具进程不在，程序起不了它（它是跟着她的会话起的），得妈妈来', healed: false };

      for (const pid of old) { try { await effects.kill(pid); } catch (error) { log(`工具进程没停掉：${error?.message ?? error}`); } }

      const ok = await pollUntil(o.settleMs.qqTool, async () => {
        const cur = (await mineProcs(who)).map((p) => p.pid);

        if (cur.some((p) => old.includes(p))) return false;

        return who === 'sister' ? true : cur.length > 0; // 妹妹的由 DSH 自己重新拉起、三妹的由她的工具箱几秒后拉起；姐姐的下一轮说话时起新的
      });

      return { did: ok ? (who === 'sister' ? '停了卡住的工具进程，下一轮说话会起新的' : '重开了工具进程') : '停了旧的，新的没起来', healed: ok };
    }
  };

  async function notifyTrouble({ who, by, action, before, after, did }) {
    const text = `${NAME[who]}不舒服：${before.summary}。${by === 'sister' && who !== 'sister' ? '姐姐给她' : '她自己'}试了「${action}」：${did}。现在：${after.summary}。`;
    await Promise.allSettled([
      Promise.resolve().then(() => effects.tellMom?.({ who, by, text: `${text}\n\n体检单：\n${after.text}` })),
      Promise.resolve().then(() => effects.tellOwner?.({ who, text: `〔看病·程序代发〕${text}妈妈那边已经写信了。` }))
    ]).then((rs) => { for (const r of rs) if (r.status === 'rejected') log(`看病没好，通知没发出去：${r.reason?.message ?? r.reason}`); });
  }

  const tellPatient = async (who, by, text) => {
    if (by !== 'sister') return;
    if (who === 'fish') await Promise.resolve(effects.tellFish?.(text)).catch(() => {});
    if (who === 'sanmei') await Promise.resolve(effects.tellSanmei?.(text)).catch(() => {});
  };

  /** 看病。by：谁发起的（目前只有 'sister'）。返回 { ok, text, healed?, skipped? }。 */
  async function treat(who, word, { by = 'sister' } = {}) {
    if (!NAME[who]) return { ok: false, text: '只能给姐姐、妹妹、三妹看病' };

    const key = actionKey(word);

    if (!key) return { ok: false, text: `看病只认这四个：${CLINIC_ACTION_NAMES.join('、')}（先「体检」看看哪儿不对）` };

    const a = CLINIC_ACTIONS[key];

    if (who === 'sanmei' && !SANMEI_ACTIONS.includes(key)) return { ok: false, text: `三妹那边没有抖音、也没有要清的锁，给她只能「${SANMEI_ACTIONS.map((k) => CLINIC_ACTIONS[k].name).join('」「')}」` };

    if (running) return { ok: false, text: `「${running}」还在做，等它做完再说` };
    if (recentCount(who, key) >= o.perHour) return { ok: false, text: `这一小时已经做过 ${o.perHour} 次「${a.name}」了，别来回折腾，过会儿再看；还不好就跟妈妈或老大说` };

    running = a.name;

    try {
      const before = await checkup(who);
      const item = before.items.find((i) => i.key === a.item);

      if (item.level === 'ok') {
        record({ kind: 'action', who, by, action: a.name, skipped: true, before: before.summary });

        await tellPatient(who, by, `${who === 'sanmei' ? '大姐' : '姐姐'}给你看过了——${a.name}那项是好的，没动`);

        return { ok: true, skipped: true, text: `体检看这项是好的（${item.text}），不用动。\n\n${before.text}` };
      }

      let r;

      try { r = await RUN[key](who, before); } catch (error) { r = { did: `做的时候出错了（${errorKind(error?.message)}）`, healed: false }; log(`看病「${a.name}」出错：${error?.message ?? error}`); }

      const after = await checkup(who);
      const healed = typeof r.healed === 'boolean' ? r.healed : after.items.find((i) => i.key === a.item)?.level === 'ok';
      let undone = '';

      if (!healed && r.undo) { try { undone = await r.undo(); } catch (error) { undone = '退回去的时候也出错了'; log(`看病退回出错：${error?.message ?? error}`); } }

      const finalCheck = undone ? await checkup(who) : after;
      record({ kind: 'action', who, by, action: a.name, did: r.did, healed, undone, before: before.summary, after: finalCheck.summary });

      if (!healed) await notifyTrouble({ who, by, action: a.name, before, after: finalCheck, did: r.did });

      const short = `${a.name}：${r.did}；${healed ? '再体检，好了' : `没好${undone ? `，${undone}` : ''}，已经给妈妈写信、跟老大说了`}`;

      await tellPatient(who, by, `${who === 'sanmei' ? '大姐' : '姐姐'}给你看过了——${short}`);

      return { ok: true, healed, text: `${short}\n\n${finalCheck.text}` };
    } finally { running = ''; }
  }

  /** 姐姐的 clinic 工具：do = 体检 / 动作名。placeKey：她这会儿在哪说话（程序读的，不是她填的）。 */
  async function request({ who, doWhat, placeKey = '', by = 'sister' }) {
    if (!enabled()) return { ok: false, text: '看病这件事还没开（11-14 才开）' };

    const refuse = placeRefusal(placeKey, houseIds());

    if (refuse) return { ok: false, text: refuse };

    const target = who === 'fish' || who === 'sanmei' ? who : 'sister';

    if (target === 'sanmei' && by !== 'sister') return { ok: false, text: '只有大姐能给三妹看病' }; // 12-16 老大：能动手的只有大姐

    if (String(doWhat ?? '').replaceAll(/\s+/g, '') === '体检') {
      const c = await checkup(target);
      record({ kind: 'checkup', who: target, by, summary: c.summary });
      await tellPatient(target, by, `${target === 'sanmei' ? '大姐' : '姐姐'}给你做了个体检：${c.summary}`);

      return { ok: true, text: c.text };
    }

    return treat(target, doWhat, { by });
  }

  /**
   * 妹妹的 feel_unwell：递给姐姐。sister = { now(), wake(), midNote(text) }（桥接给真的），nowFact(who, text, source) 写当下。
   * 返回给妹妹看的话。
   */
  async function feelUnwell({ text, placeKey = '', sister = {}, nowFact = () => {}, from = 'fish' }) {
    const F = UNWELL_FROM[from] || UNWELL_FROM.fish;
    const me = UNWELL_FROM[from] ? from : 'fish';

    if (!enabled()) return { ok: false, text: '这个还没开（11-14 才开）。不舒服可以直接跟老大说，或者给妈妈写信' };

    const refuse = placeRefusal(placeKey, houseIds());

    if (refuse) return { ok: false, text: refuse };

    const what = String(text ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, 300);

    if (!what) return { ok: false, text: '写一句哪儿不对劲' };
    if (rows().filter((r) => r.kind === 'unwell' && (r.who || 'fish') === me && now() - r.at < 3600e3).length >= o.unwellPerHour) return { ok: false, text: `这一小时已经跟${F.bigSis}说过好几次了，${F.bigSis}会来看的；急的话直接跟老大说` };

    try { nowFact('sister', `${F.said}说她不舒服：${what.slice(0, 60)}`, F.said); } catch (error) { log(`当下没写上：${error?.message ?? error}`); }
    // 12-16 另一个妹妹也知道一声（只知道，看病动手的还是大姐）
    try { nowFact(F.sib, `${F.sibSays}说她不舒服：${what.slice(0, 60)}（跟大姐说了）`, F.sibSays); } catch (error) { log(`当下没写上：${error?.message ?? error}`); }

    const ask = `${F.said}说她不舒服：${what}。想给她看看，就用 clinic（who=${F.who}，先 do=体检）。`;
    let how = '';
    const st = await Promise.resolve(sister.now?.()).catch(() => null);

    if (st && st.busy) how = (await Promise.resolve(sister.midNote?.(ask)).catch(() => false)) ? 'inject' : '';
    else if (st) { const w = await Promise.resolve(sister.wake?.()).catch(() => null); how = w?.ok ? 'wake' : ''; }

    if (!how) {
      const msg = `${F.said}说她不舒服：${what}。姐姐这会儿没接上（${st ? '叫不醒或者在歇着' : '她那边没在运行'}）。`;
      await Promise.allSettled([
        Promise.resolve().then(() => effects.tellMom?.({ who: me, by: me, text: msg, placeKey })),
        Promise.resolve().then(() => effects.tellOwner?.({ who: me, text: `〔看病·程序代发〕${msg}已经给妈妈写信了。` }))
      ]);
    }

    record({ kind: 'unwell', who: me, by: me, what, delivered: how || 'fallback' });

    return {
      ok: true,
      text: how === 'inject' ? `跟${F.bigSis}说了（她正在说话，这一轮就能看到）` : how === 'wake' ? `跟${F.bigSis}说了，叫醒她了，她会来看你` : `${F.bigSis}这会儿没接上，已经给妈妈写信、也跟老大说了`
    };
  }

  return { checkup, treat, request, feelUnwell, history, recentCount, rows };
}

/** 控制台「看病记录」那块：这个人（被看的）最近 30 条，新的在前。开关开没开也带上。 */
export function clinicOrgan(root, who, { file = path.join(root, '共享', '看病记录.jsonl'), n = 30 } = {}) {
  let list = [];

  try { list = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r && r.who === who); } catch { list = []; }

  let on = false;

  try { on = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8').replace(/^\uFEFF/, '')).clinic?.enabled === true; } catch { on = false; }

  return { ok: true, enabled: on, list: list.slice(-n).reverse() };
}

// ── 真的探测和动手（桥接用；测试不用这些） ──

/** 本机 node 进程的进程号 + 命令行（PowerShell 查，只读）。 */
export function listNodeProcs() {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"],
    { windowsHide: true, timeout: 20e3, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      if (err) { resolve(null);

 return; }

      try { const j = JSON.parse(String(out || '[]')); resolve((Array.isArray(j) ? j : [j]).map((p) => ({ pid: Number(p.ProcessId), cmd: String(p.CommandLine || '') }))); } catch { resolve(null); }
    });
  });
}

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;

  try { process.kill(pid, 0);

 return true; } catch (error) { return error?.code === 'EPERM'; }
}

export async function cdpList(port) {
  try { const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });

 return r.ok ? await r.json() : null; } catch { return null; }
}

export async function cdpOpen(port, url) {
  const r = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURI(url)}`, { method: 'PUT', signal: AbortSignal.timeout(8000) });

  if (!r.ok) throw new Error(`开页面没成（${r.status}）`);

  return r.json();
}

export async function cdpClose(port, id) {
  await fetch(`http://127.0.0.1:${port}/json/close/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
}

/** 叫醒记忆服务：经 explorer.exe 起 start-memory-hidden.vbs（不进桥接的 Job，桥接重启也带不走它）。 */
export function startMemoryService(root) {
  return new Promise((resolve) => {
    execFile('explorer.exe', [path.join(root, 'start-memory-hidden.vbs')], { windowsHide: true, timeout: 15e3 }, () => resolve()); // explorer 常常回 1，不算错
  });
}
