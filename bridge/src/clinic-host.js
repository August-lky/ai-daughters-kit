// 看病（src/clinic.js）在桥接里用的真东西：读哪些文件、问哪些本机服务、怎么写信和发 QQ。
// 桥接只给它几样自己手里才有的（妹妹 QQ 的连接状态、用妹妹的号发消息、妈妈信箱），其余都在这里，桥接里只加几行。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClinic, listNodeProcs, pidAlive, cdpList, cdpOpen, cdpClose, startMemoryService, placeRefusal, bodyFlags } from './clinic.js';
import { createNowFacts, NOW_DEFAULTS } from './now-facts.js';
import { brainOf } from './brains.js';
import { putMidNote } from './midnote.js';
import { readAcceptedTokens } from '../sister/live-server.mjs';
import { residentBrain } from '../sister/qq-mcp-who.mjs'; // 12-16 三妹的当下（她不在 brains.json 里）

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

/** 文件最后一段按行读 JSON（只读尾巴，文件大也不慢）。 */
function tailJsonl(file, bytes = 300 * 1024) {
  try {
    const fd = fs.openSync(file, 'r');

    try {
      const {size} = fs.fstatSync(fd), start = Math.max(0, size - bytes), buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);

      return buf.toString('utf8').split('\n').slice(start ? 1 : 0).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } finally { fs.closeSync(fd); }
  } catch { return []; }
}

/**
 * fishQq() → { connected, lastAt }（桥接的 SnowLuma 连接状态 + 最近收到消息的时间）；
 * sendFishOwner(text)：用妹妹的号给老大发一条；momMailbox：桥接里那个信箱。
 */
const clinicProbeMemory = async () => { try { return (await fetch('http://127.0.0.1:3210/health', { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } };

export function createHostClinic({ root, getCfg, momMailbox, fishQq, sendFishOwner, skewMs = () => 0, log = () => {} }) {
  const sisterDir = path.join(root, 'sister');
  const sisterCfg = () => readJson(path.join(sisterDir, 'config.json')) || {};
  const sanmeiDir = path.join(root, 'sanmei');
  const sanmeiCfg = () => readJson(path.join(sanmeiDir, 'config.json')) || {};
  const pluginState = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'state');
  const ownerKey = () => (getCfg().ownerQQ ? `private:${getCfg().ownerQQ}` : '');

  // 姐姐自己那个号的 OneBot（地址和令牌从 SnowLuma 的配置里读，不另存）；12-16 三妹的号同一个读法（getC 换成她的 config）
  async function sisterOnebot(action, params = {}, getC = sisterCfg) {
    const c = getC();
    const j = readJson(path.join(c.snowlumaConfigDir || '', `onebot_${c.selfQQ}.json`));
    const h = j?.networks?.httpServers?.[0];

    if (!h?.port) throw new Error('QQ 接口没配');

    const r = await fetch(`http://${h.host || '127.0.0.1'}:${h.port}/${action}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(h.accessToken ? { authorization: `Bearer ${h.accessToken}` } : {}) },
      body: JSON.stringify(params), signal: AbortSignal.timeout(8000)
    });
    const d = await r.json().catch(() => null);

    if (!d || d.status !== 'ok') throw new Error(`${action} 没成`);

    return d.data;
  }

  // 姐姐进程里的本地小服务（sister/live-server.mjs）
  async function sisterLive(pathname, body) {
    const token = readAcceptedTokens({ tokenFile: path.join(root, 'state', 'console-token'), bridgeConfigFile: path.join(root, 'config.json') })[0] || '';
    const port = Number(sisterCfg().liveServer?.port) || 3101;
    const r = await fetch(`http://127.0.0.1:${port}${pathname}`, {
      method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-console-token': token },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(8000)
    });

    return r.json().catch(() => null);
  }

  const sisterNow = async () => { try { const j = await sisterLive('/now');

 return j?.ok ? j : null; } catch { return null; } };

  function nowFact(who, text, source) {
    const file = who === 'sanmei' ? residentBrain(root, 'sanmei').nowFacts : brainOf(who === 'fish' ? 'whale' : 'sister').nowFacts;
    const facts = createNowFacts(file, { cfg: { ...NOW_DEFAULTS, maxTextLen: 120 } });

    return facts.apply([{ op: 'add', text, ttl: '今天' }], { source, placeOf: () => ({ key: '', scope: 'house' }) });
  }

  function toolErrors(who, minutes) {
    if (who === 'fish') {
      const since = Date.now() - (Number(skewMs()) || 0) - minutes * 60e3; // tool-calls.jsonl 记的是真实时间

      return tailJsonl(path.join(root, 'state', 'tool-calls.jsonl')).filter((r) => r.type === 'result' && r.ok === false && Date.parse(r.time) > since).map((r) => ({ tool: r.tool, why: r.error }));
    }

    const since = Date.now() - minutes * 60e3;

    return tailJsonl(path.join(who === 'sanmei' ? sanmeiDir : sisterDir, 'state', 'tool-errors.jsonl'), 100 * 1024).filter((r) => Number(r.at) > since).map((r) => ({ tool: r.name, why: r.why }));
  }

  async function qq(who) {
    if (who === 'fish') return fishQq();

    if (who === 'sanmei') { // 12-16 三妹：她自己的号连没连着 + 她最后一条聊天记录
      let connected = null;

      try { const st = await sisterOnebot('get_status', {}, sanmeiCfg); connected = st?.online !== false && st?.good !== false; } catch { connected = false; }

      let lastAt = 0;

      try { lastAt = fs.statSync(path.join(sanmeiDir, 'state', 'chat.jsonl')).mtimeMs; } catch { /* 还没记录 */ }

      return { connected, lastAt };
    }

    let connected = null;

    try { const s = await sisterOnebot('get_status'); connected = s?.online !== false && s?.good !== false; } catch { connected = false; }

    let lastAt = 0;

    try { for (const f of fs.readdirSync(path.join(sisterDir, '聊天记录'))) lastAt = Math.max(lastAt, fs.statSync(path.join(sisterDir, '聊天记录', f)).mtimeMs); } catch { /* 没有记录 */ }

    return { connected, lastAt };
  }

  function letter({ by, text, placeKey }) {
    const key = by === 'sister' ? 'sister' : by === 'sanmei' ? 'sanmei' : placeKey || ownerKey();

    try { return momMailbox.writeLetter({ key, fromLabel: by === 'sister' ? '姐姐看病' : by === 'sanmei' ? '三妹不舒服' : '妹妹不舒服', text }); }
    catch { return momMailbox.writeNotice({ text, fromLabel: '看病' }); } // 当天的信写满了就记成通知
  }

  const cfg = () => getCfg();
  const clinic = createClinic({
    root,
    enabled: () => cfg().clinic?.enabled === true,
    houseIds: () => [...Object.keys(cfg().houseGroups || {}), ...(sisterCfg().houseGroups || [])].map(String),
    ports: { fish: Number(cfg().douyin?.fishPort) || 9227, sister: Number(cfg().douyin?.sisterPort) || 9228 },
    locks: {
      fish: [{ name: '抖音私信的锁', file: path.join(pluginState, 'chat-loop.lock') }, { name: '刷视频的锁', file: path.join(pluginState, 'watch-loop.lock') }],
      sister: [{ name: '抖音影子的锁', file: path.join(root, 'state', 'douyin-sister-shadow.lock') }]
    },
    toolPidFile: { sanmei: path.join(sanmeiDir, 'state', 'qq-mcp.pid') }, // 12-16 她的 QQ 工具进程自己写的
    skewMs,
    log,
    probes: {
      procs: listNodeProcs,
      toolErrors,
      qq,
      memoryUp: async () => { try { return (await fetch('http://127.0.0.1:3210/health', { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } },
      cdpList,
      body: (who) => readJson(who === 'fish' ? path.join(root, 'state', 'physio-fish.json') : who === 'sanmei' ? path.join(sanmeiDir, 'state', 'physio-sanmei.json') : path.join(sisterDir, 'state', 'physio-sister.json'))?.now || null,
      pidAlive,
      sisterBusy: async () => Boolean((await sisterNow())?.busy)
    },
    effects: {
      cdpOpen, cdpClose,
      startMemory: () => startMemoryService(root),
      kill: (pid) => process.kill(pid),
      tellMom: (o) => letter(o),
      tellOwner: async ({ who, text }) => (who === 'sister' ? sisterOnebot('send_private_msg', { user_id: Number(cfg().ownerQQ), message: text })
        : who === 'sanmei' ? sisterOnebot('send_private_msg', { user_id: Number(cfg().ownerQQ), message: text }, sanmeiCfg) : sendFishOwner(text)),
      tellFish: (text) => nowFact('fish', text, '姐姐'),
      tellSanmei: (text) => nowFact('sanmei', text, '大姐')
    }
  });

  /** 姐姐的 clinic 请求（她 QQ 工具进程 → 控制台接口）。她在哪说话由程序读，不信请求里写的。 */
  async function sisterRequest(body) {
    const st = await sisterNow();
    const placeKey = st?.current?.key || readJson(path.join(sisterDir, 'state', 'current-peer.json'))?.key || '';
    const w = String(body?.who ?? '').trim();
    const who = /^(妹妹|二姐|小鲸鱼|fish)$/.test(w) ? 'fish' : /^(三妹|白珑|sanmei)$/.test(w) ? 'sanmei' : 'sister'; // 12-16 加三妹

    return clinic.request({ who, doWhat: body?.do, placeKey, by: 'sister' });
  }

  const bigSister = {
    now: sisterNow,
    wake: async () => { try { return await sisterLive('/action', { action: 'wake' }); } catch { return null; } },
    midNote: (t) => putMidNote(path.join(sisterDir, 'state', 'mid-note.json'), t)
  };

  /** 妹妹的 feel_unwell（她的 QQ 工具进程 → 会话接口，key 已经验过令牌）。 */
  function fishUnwell({ text, key }) {
    return clinic.feelUnwell({ text, placeKey: key, nowFact, sister: bigSister, from: 'fish' });
  }

  /** 12-16 三妹的 feel_unwell：一样递给大姐（能动手的只有大姐）。她在哪说话程序读，不信请求里写的。 */
  function sanmeiUnwell({ text }) {
    const placeKey = readJson(path.join(sanmeiDir, 'state', 'current-peer.json'))?.key || '';

    return clinic.feelUnwell({ text, placeKey, nowFact, sister: bigSister, from: 'sanmei' });
  }

  /**
   * 2026-12-16 白珑（三妹）的 clinic：只有「体检」——她自己的程序在不在、最近工具报错、最后有聊天记录、记忆服务、身体数值；
   * 动作（重开工具、清锁、开抖音私信页）她那边没有对应的东西，不做。她在哪说话程序读 sanmei/state/current-peer.json，不信请求里写的。
   * probes 测试换假的：procs() → [{ pid, cmd }] | null，memoryUp() → bool，now()。
   */
  async function sanmeiRequest(body = {}, { procs = listNodeProcs, memoryUp = clinicProbeMemory, now = Date.now } = {}) {
    if (cfg().clinic?.enabled !== true) return { ok: false, text: '看病这件事还没开（11-14 才开）' };

    const sdir = path.join(root, 'sanmei', 'state');
    const refuse = placeRefusal(readJson(path.join(sdir, 'current-peer.json'))?.key || '', [...Object.keys(cfg().houseGroups || {}), ...(sisterCfg().houseGroups || [])].map(String));

    if (refuse) return { ok: false, text: refuse };
    if (String(body.do ?? '').replaceAll(/\s+/g, '') !== '体检') return { ok: false, text: '你这边只能「体检」（看自己的程序、工具报错、QQ、记忆、身体）；动手看病的只有大姐，真不对劲就用 feel_unwell 跟大姐说（也可以 qq_mom_mailbox 给妈妈写信）' };

    const t = now();
    const ago = (ms) => { const m = Math.max(0, Math.round((t - ms) / 60e3));

      return m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.round(m / 60)} 小时前` : `${Math.round(m / 1440)} 天前`; };

    const list = (await Promise.resolve(procs()).catch(() => null)) || null;
    const mine = list ? list.filter((p) => /(^|[\s"\\/])sanmei\.mjs\b/i.test(String(p.cmd || ''))) : null; // 12-16 她是 cwd=sanmei 起的，命令行只有「sanmei.mjs」
    const errs = tailJsonl(path.join(sdir, 'tool-errors.jsonl'), 100 * 1024).filter((r) => Number(r.at) > t - 30 * 60e3);
    const byTool = new Map();

    for (const e of errs) byTool.set(e.name, (byTool.get(e.name) || 0) + 1);

    const worst = [...byTool.entries()].sort((a, b) => b[1] - a[1]);
    const top = worst[0]?.[1] || 0;
    let lastAt = 0;

    try { lastAt = fs.statSync(path.join(sdir, 'chat.jsonl')).mtimeMs; } catch { /* 还没记录 */ }

    const flags = bodyFlags(readJson(path.join(sdir, 'physio-sanmei.json'))?.now || null);
    const up = await Promise.resolve(memoryUp()).catch(() => false);
    const items = [
      { name: '自己的程序', level: mine == null ? 'warn' : mine.length > 0 ? 'ok' : 'bad', text: mine == null ? '看不出来（查进程没查成）' : mine.length > 0 ? '在跑' : '没找到（可能正在重启）' },
      { name: '自己的工具', level: top >= 6 ? 'bad' : top >= 3 ? 'warn' : 'ok', text: worst.length > 0 ? `最近半小时${worst.slice(0, 3).map(([n, c]) => `${n} 报错 ${c} 次`).join('；')}` : '最近半小时没报错' },
      { name: 'QQ', level: lastAt > 0 && t - lastAt < 12 * 3600e3 ? 'ok' : 'warn', text: lastAt > 0 ? `最后一次有聊天记录是${ago(lastAt)}` : '还没有聊天记录' },
      { name: '记忆', level: up ? 'ok' : 'bad', text: up ? '记忆服务能问到' : '记忆服务没在听（想不起东西、记不进去）' },
      { name: '身体', level: flags && flags.length > 0 ? 'warn' : 'ok', text: flags == null ? '身体数值还没有记录' : flags.length > 0 ? flags.join('、') : '身体数值都在正常范围' }
    ];
    const problems = items.filter((i) => i.level !== 'ok');
    const summary = problems.length > 0 ? `${problems.length} 项不对劲：${problems.map((p) => p.name).join('、')}` : '都正常';
    const clock = new Date(t - (Number(skewMs()) || 0) + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');
    const lines = items.map((i) => `· ${i.name}：${i.text}${i.level === 'bad' ? '〔要紧〕' : i.level === 'warn' ? '〔不太对〕' : ''}`);

    try { fs.mkdirSync(path.join(root, '共享'), { recursive: true }); fs.appendFileSync(path.join(root, '共享', '看病记录.jsonl'), `${JSON.stringify({ at: t, kind: 'checkup', who: 'sanmei', by: 'sanmei', summary })}\n`); } catch (error) { log(`看病记录没记下：${error?.message ?? error}`); }

    return { ok: true, text: `体检单（白珑，${clock}）\n${lines.join('\n')}\n${problems.length > 0 ? `一共 ${summary}。` : '都正常。'}` };
  }

  return { clinic, sisterRequest, fishUnwell, sanmeiUnwell, sanmeiRequest };
}
