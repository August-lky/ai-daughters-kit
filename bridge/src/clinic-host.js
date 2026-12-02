// 看病（src/clinic.js）在桥接里用的真东西：读哪些文件、问哪些本机服务、怎么写信和发 QQ。
// 桥接只给它几样自己手里才有的（妹妹 QQ 的连接状态、用妹妹的号发消息、妈妈信箱），其余都在这里，桥接里只加几行。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClinic, listNodeProcs, pidAlive, cdpList, cdpOpen, cdpClose, startMemoryService } from './clinic.js';
import { createNowFacts, NOW_DEFAULTS } from './now-facts.js';
import { brainOf } from './brains.js';
import { putMidNote } from './midnote.js';
import { readAcceptedTokens } from '../sister/live-server.mjs';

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
export function createHostClinic({ root, getCfg, momMailbox, fishQq, sendFishOwner, skewMs = () => 0, log = () => {} }) {
  const sisterDir = path.join(root, 'sister');
  const sisterCfg = () => readJson(path.join(sisterDir, 'config.json')) || {};
  const pluginState = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'state');
  const ownerKey = () => (getCfg().ownerQQ ? `private:${getCfg().ownerQQ}` : '');

  // 姐姐自己那个号的 OneBot（地址和令牌从 SnowLuma 的配置里读，不另存）
  async function sisterOnebot(action, params = {}) {
    const c = sisterCfg();
    const j = readJson(path.join(c.snowlumaConfigDir || '', `onebot_${c.selfQQ}.json`));
    const h = j?.networks?.httpServers?.[0];

    if (!h?.port) throw new Error('姐姐的 QQ 接口没配');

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
    const facts = createNowFacts(brainOf(who === 'fish' ? 'whale' : 'sister').nowFacts, { cfg: { ...NOW_DEFAULTS, maxTextLen: 120 } });

    return facts.apply([{ op: 'add', text, ttl: '今天' }], { source, placeOf: () => ({ key: '', scope: 'house' }) });
  }

  function toolErrors(who, minutes) {
    if (who === 'fish') {
      const since = Date.now() - (Number(skewMs()) || 0) - minutes * 60e3; // tool-calls.jsonl 记的是真实时间

      return tailJsonl(path.join(root, 'state', 'tool-calls.jsonl')).filter((r) => r.type === 'result' && r.ok === false && Date.parse(r.time) > since).map((r) => ({ tool: r.tool, why: r.error }));
    }

    const since = Date.now() - minutes * 60e3;

    return tailJsonl(path.join(sisterDir, 'state', 'tool-errors.jsonl'), 100 * 1024).filter((r) => Number(r.at) > since).map((r) => ({ tool: r.name, why: r.why }));
  }

  async function qq(who) {
    if (who === 'fish') return fishQq();

    let connected = null;

    try { const s = await sisterOnebot('get_status'); connected = s?.online !== false && s?.good !== false; } catch { connected = false; }

    let lastAt = 0;

    try { for (const f of fs.readdirSync(path.join(sisterDir, '聊天记录'))) lastAt = Math.max(lastAt, fs.statSync(path.join(sisterDir, '聊天记录', f)).mtimeMs); } catch { /* 没有记录 */ }

    return { connected, lastAt };
  }

  function letter({ by, text, placeKey }) {
    const key = by === 'sister' ? 'sister' : placeKey || ownerKey();

    try { return momMailbox.writeLetter({ key, fromLabel: by === 'sister' ? '姐姐看病' : '妹妹不舒服', text }); }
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
    skewMs,
    log,
    probes: {
      procs: listNodeProcs,
      toolErrors,
      qq,
      memoryUp: async () => { try { return (await fetch('http://127.0.0.1:3210/health', { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } },
      cdpList,
      body: (who) => readJson(who === 'fish' ? path.join(root, 'state', 'physio-fish.json') : path.join(sisterDir, 'state', 'physio-sister.json'))?.now || null,
      pidAlive,
      sisterBusy: async () => Boolean((await sisterNow())?.busy)
    },
    effects: {
      cdpOpen, cdpClose,
      startMemory: () => startMemoryService(root),
      kill: (pid) => process.kill(pid),
      tellMom: (o) => letter(o),
      tellOwner: async ({ who, text }) => (who === 'sister' ? sisterOnebot('send_private_msg', { user_id: Number(cfg().ownerQQ), message: text }) : sendFishOwner(text)),
      tellFish: (text) => nowFact('fish', text, '姐姐')
    }
  });

  /** 姐姐的 clinic 请求（她 QQ 工具进程 → 控制台接口）。她在哪说话由程序读，不信请求里写的。 */
  async function sisterRequest(body) {
    const st = await sisterNow();
    const placeKey = st?.current?.key || readJson(path.join(sisterDir, 'state', 'current-peer.json'))?.key || '';
    const who = /^(妹妹|fish)$/.test(String(body?.who ?? '')) ? 'fish' : 'sister';

    return clinic.request({ who, doWhat: body?.do, placeKey, by: 'sister' });
  }

  /** 妹妹的 feel_unwell（她的 QQ 工具进程 → 会话接口，key 已经验过令牌）。 */
  function fishUnwell({ text, key }) {
    return clinic.feelUnwell({
      text, placeKey: key, nowFact,
      sister: {
        now: sisterNow,
        wake: async () => { try { return await sisterLive('/action', { action: 'wake' }); } catch { return null; } },
        midNote: (t) => putMidNote(path.join(sisterDir, 'state', 'mid-note.json'), t)
      }
    });
  }

  return { clinic, sisterRequest, fishUnwell };
}
