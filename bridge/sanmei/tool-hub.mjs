// 白珑的工具箱（2026-12-16 老大：大姐那一整套工具「全部都接上」）。
//
// 她拿不到 MCP（Codex 的 MCP 只能走 code mode，开了她就能跑代码碰电脑，老大不开），所以还是「她写 do → 程序替她调」：
// 这里是程序这一头的 MCP 客户端——常驻起几个工具服务子进程（stdio），启动时 tools/list，她 do 里写到的工具名就转过去 callTool，
// 结果（文字截到 RESULT_MAX 字、图片存进 imgDir）下一回合递回给她。子进程挂了自动重起（退避），起不来只是这件事做不成，不耽误她说话。
//
// 服务一律跟大姐同一份代码：sister/qq-mcp.mjs（QQ_MCP_WHO=sanmei）、src/mcp-web-search-safe.js（只放大姐放行的那几样）。见 sanmei.mjs 的 TOOL_SERVERS。
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export const RESULT_MAX = 6000; // 一件的结果最多递回这么多字（web_fetch 这类要够看）
export const DEFAULT_TIMEOUT_MS = 90_000;
// 慢的工具多等一会儿（合成语音、听歌认谱、看视频、拍照画画、后台抓网页）；超时只算这件没做成
export const SLOW_TOOLS = Object.freeze({
  qq_send_voice: 400_000, piano: 150_000, take_photo: 300_000, draw_picture: 300_000, qq_message_images: 240_000, eyes_look: 240_000,
  bili_debrief: 300_000, bili_video: 240_000, music_score: 300_000, hot_last30days: 240_000, book_fetch: 180_000, web_fetch: 120_000,
  web_resources: 120_000, web_fetch_image: 120_000, qq_explore: 180_000, kitchen: 120_000, qq_read_file: 180_000
});
const START_TIMEOUT_MS = 30_000;
const RESTART_DELAYS = Object.freeze([5000, 30_000, 120_000, 600_000]);

const IMG_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/** 说明的第一句（目录里一行一个工具用）。 */
export function firstSentence(desc, max = 70) {
  const t = String(desc ?? '').replaceAll(/\s+/g, ' ').trim();
  const m = /^(.+?[。！？；]|.+$)/.exec(t);
  const s = (m ? m[1] : t).replace(/[。；]$/, '');

  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function typeOf(p = {}) {
  if (Array.isArray(p.enum)) return `可选：${p.enum.map((v) => JSON.stringify(v)).join(' / ')}`;
  if (p.type === 'array') return `数组${p.items?.type ? `（每项${p.items.type === 'object' ? '一个对象' : ` ${p.items.type}`}）` : ''}`;
  if (Array.isArray(p.type)) return p.type.join(' 或 ');
  if (p.anyOf) return p.anyOf.map((x) => x.type || '').filter(Boolean).join(' 或 ') || '任意';

  return p.type || '任意';
}

/** 一个工具的完整说明 + 参数（从 inputSchema 读）。 */
export function helpText(tool) {
  const s = tool.inputSchema || {};
  const req = new Set(s.required || []);
  const lines = [`【${tool.name}】${String(tool.description || '').trim()}`];
  const props = Object.entries(s.properties || {});

  if (props.length === 0) lines.push('参数：不用填（args 写 {}）。');
  else {
    lines.push('参数（写在 args 那段 JSON 里）：');

    for (const [k, p] of props) {
      lines.push(`- ${k}（${typeOf(p)}，${req.has(k) ? '必填' : '可不填'}）${p.description ? `：${p.description}` : ''}`);
      const inner = p.type === 'object' ? p.properties : p.type === 'array' && p.items?.type === 'object' ? p.items.properties : null;

      if (inner) for (const [k2, p2] of Object.entries(inner)) lines.push(`    · ${k2}（${typeOf(p2)}）${p2.description ? `：${p2.description}` : ''}`);
    }
  }

  return lines.join('\n');
}

/**
 * servers：[{ name, title, command, args, env, cwd, allow? }]——allow 给了就只认名单里的工具（跟大姐 --allowedTools 放行的一样）。
 * imgDir：工具返回的图存这儿（只留最近 keepImages 张）。onToolError({ name, why })：工具报错时记一笔（self_view 里看得到）。
 */
export function createToolHub({ servers = [], imgDir, log = () => {}, onToolError = () => {}, keepImages = 40, maxImagesPerCall = 4, restartDelays = RESTART_DELAYS, startTimeoutMs = START_TIMEOUT_MS } = {}) {
  const S = servers.map((cfg) => ({ cfg, client: null, up: false, starting: null, tools: new Map(), fails: 0, timer: null, stderr: '' }));
  let closed = false;

  const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => { setTimeout(() => rej(new Error(`${what}超时`)), ms).unref?.(); })]);

  function scheduleRestart(s) {
    if (closed || s.timer) return;

    const wait = restartDelays[Math.min(s.fails, restartDelays.length - 1)];
    s.timer = setTimeout(() => { s.timer = null; connect(s).catch(() => {}); }, wait);
    s.timer.unref?.();
  }

  function markDown(s, client, why) {
    if (s.client !== client || closed) return;

    s.up = false;
    s.client = null;
    log(`[工具] ${s.cfg.name} 断了（${why}），等会儿重起`);
    scheduleRestart(s);
  }

  async function connectOnce(s) {
    const { name, command, args = [], env = {}, cwd, allow } = s.cfg;
    const transport = new StdioClientTransport({ command, args, env: { ...process.env, ...env }, cwd, stderr: 'pipe' });
    transport.stderr?.on('data', (d) => { s.stderr = (s.stderr + d).slice(-2000); });
    const client = new Client({ name: 'sanmei-tools', version: '1.0.0' });

    try {
      await withTimeout(client.connect(transport), startTimeoutMs, `${name} 启动`);
      const { tools } = await withTimeout(client.listTools(), startTimeoutMs, `${name} 列工具`);
      const ok = Array.isArray(allow) ? new Set(allow) : null;
      s.tools = new Map(tools.filter((t) => !ok || ok.has(t.name)).map((t) => [t.name, t]));
    } catch (error) {
      await client.close().catch(() => {});
      throw new Error(`${error?.message ?? error}${s.stderr ? `（${s.stderr.trim().split(/\r?\n/).at(-1).slice(0, 200)}）` : ''}`);
    }

    // 挂在 client 上（transport.onclose 归 SDK 自己用：它要靠那个把半路的请求都判失败）
    client.onclose = () => markDown(s, client, '进程退了'); // SDK 的 Client 不是 EventTarget，别改成 addEventListener
    client.onerror = (e) => log(`[工具] ${name} 出错：${e?.message ?? e}`);
    s.client = client;
    s.up = true;
    s.fails = 0;
    log(`[工具] ${name} 起来了（${s.tools.size} 个工具）`);
  }

  function connect(s) {
    if (closed) return Promise.reject(new Error('工具箱关了'));
    if (s.up) return Promise.resolve();

    s.starting ||= connectOnce(s).catch((error) => {
      s.fails += 1;
      log(`[工具] ${s.cfg.name} 没起来（第 ${s.fails} 回）：${error?.message ?? error}`);
      scheduleRestart(s);
      throw error;
    }).finally(() => { s.starting = null; });

    return s.starting;
  }

  const serverOf = (name) => S.find((s) => s.tools.has(name)) || null;
  const all = () => S.flatMap((s) => [...s.tools.values()].map((t) => ({ ...t, server: s.cfg.name, title: s.cfg.title || s.cfg.name })));

  function saveImages(content) {
    const out = [];

    if (!imgDir) return out;

    fs.mkdirSync(imgDir, { recursive: true });

    for (const c of content.filter((x) => x?.type === 'image' && x.data).slice(0, maxImagesPerCall)) {
      const f = path.join(imgDir, `tool-${Date.now()}-${out.length}.${IMG_EXT[c.mimeType] || 'png'}`);

      try { fs.writeFileSync(f, Buffer.from(c.data, 'base64')); out.push(f); } catch (error) { log(`[工具] 图存不下：${error?.message ?? error}`); }
    }

    try {
      const old = fs.readdirSync(imgDir).filter((f) => f.startsWith('tool-')).sort();

      for (const f of old.slice(0, Math.max(0, old.length - keepImages))) fs.unlinkSync(path.join(imgDir, f));
    } catch { /* 删不掉下回再删 */ }

    return out;
  }

  /** 调一个工具：返回 { ok, text, images }，不抛出去。 */
  async function call(name, args = {}, { timeoutMs } = {}) {
    const s = serverOf(name);

    if (!s) return { ok: false, text: `没有「${name}」这个工具`, images: [] };

    try { await connect(s); } catch { return { ok: false, down: true, text: '这个工具的服务这会儿没起来（程序在重起），过一会儿再试', images: [] }; }

    const {client} = s;

    try {
      const r = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs || SLOW_TOOLS[name] || DEFAULT_TIMEOUT_MS });
      const content = Array.isArray(r?.content) ? r.content : [];
      let text = content.filter((c) => c?.type === 'text').map((c) => c.text).join('\n').trim();
      const images = saveImages(content);
      const other = content.filter((c) => c && c.type !== 'text' && c.type !== 'image').length;

      if (other > 0) text += `\n（另外还有 ${other} 样不是文字也不是图的东西，看不了）`;
      if (text.length > RESULT_MAX) text = `${text.slice(0, RESULT_MAX)}……（后面还有 ${text.length - RESULT_MAX} 字，略了）`;
      if (r?.isError) onToolError({ name, why: text.slice(0, 160) });

      return { ok: !r?.isError, text: text || (images.length > 0 ? '（结果是图，附在后面了）' : '（没返回什么）'), images };
    } catch (error) {
      const why = String(error?.message ?? error);
      onToolError({ name, why: why.slice(0, 160) });

      if (/closed|Connection|EPIPE|not connected/i.test(why)) markDown(s, client, why.slice(0, 80));

      return { ok: false, text: /timed? ?out|超时/i.test(why) ? '等太久没回来，这件算没做成' : `没做成：${why.slice(0, 300)}`, images: [] };
    }
  }

  return {
    /** 起所有服务（各自失败不影响别的）；返回 { up, down }。 */
    async start() {
      const r = await Promise.allSettled(S.map((s) => connect(s)));

      return { up: S.filter((s, i) => r[i].status === 'fulfilled').map((s) => s.cfg.name), down: S.filter((s, i) => r[i].status !== 'fulfilled').map((s) => s.cfg.name) };
    },
    has: (name) => Boolean(serverOf(name)),
    names: () => all().map((t) => t.name),
    call,
    /** 一个工具的完整说明；name 空或不认识就给目录。 */
    help(name) {
      const n = String(name ?? '').trim();
      const t = n && all().find((x) => x.name === n);

      if (t) return helpText(t);

      return `${n ? `没有「${n}」这个工具。` : ''}能用的工具：\n${this.catalog()}`;
    },
    /** 精简目录：按服务分组，一行一个「名字：第一句」。 */
    catalog() {
      return S.filter((s) => s.tools.size > 0).map((s) => `${s.cfg.title || s.cfg.name}：\n${[...s.tools.values()].map((t) => `- ${t.name}：${firstSentence(t.description)}`).join('\n')}`).join('\n');
    },
    status: () => S.map((s) => ({ name: s.cfg.name, up: s.up, tools: s.tools.size, fails: s.fails })),
    async close() {
      closed = true;

      for (const s of S) { clearTimeout(s.timer); s.timer = null; s.up = false; await s.client?.close().catch(() => {}); s.client = null; }
    }
  };
}
