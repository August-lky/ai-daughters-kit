// 联网搜索（MCP `web_search` 的实现）。
//
// 设计目标：**优先复用 DSH 原本的联网搜索能力**，而不是自己抓 Bing 的搜索结果页。
//
// DSH 的 `web_search` 工具背后是 `@deepseek-ai/dsh-web-search-deepseek`：
// 向 DeepSeek 的 Anthropic 兼容 Messages 端点发一次带 `web_search_20250305`
// 服务端工具的请求，从 `web_search_tool_result` 里取结构化结果。本模块照同一
// 端点/模型/工具参数实现一份最小客户端，于是 QQ 里的 AI 和 DSH 里的 AI 拿到的是
// **同一路搜索结果**；搜索词只发给 DeepSeek（也就是本来就在处理这段对话的同一家），
// 不再把群聊里提炼出来的词发给 Bing。
//
// 凭据解析顺序与 DSH 一致：
//   1. config.json 的 `webSearch.apiKey`（不推荐，明文）
//   2. 环境变量 `DEEPSEEK_API_KEY`（可用 `webSearch.apiKeyEnv` 改）
//   3. DSH 的 `$DSH_HOME/.credentials.yaml` → `refs.<ref>`（DSH 的 Models 页写入的 key）
// 都没有时：依次试不要 key 的兜底（百度手机版 → 搜狗 → 必应国际版），保证"永远有一个能用的搜索"。
//
// 2026-10-30 联网搜索修复（小鲸鱼连着两回搜到空结果）：
// - 原来的 Bing 兜底走 `cn.bing.com/search`，现在这个地址会 301 到 `www.bing.com/?q=...`（首页，
//   不是搜索页），拿回来的是首页 HTML，解析出 0 条。改走 `www.bing.com/search`。
// - 必应的 RSS 偶尔会给一屏跟搜索词毫无关系的结果（同一句话重复请求，有时对有时错），
//   所以每个兜底拿到结果后都要做"相关性检查"，对不上就换下一个，而不是把乱结果交给她。
// - 新增百度（手机版页面）、搜狗两个不要 key 的兜底（实测国内网络 + 代理下都能直接拿到结果页；
//   电脑版百度会直接转到图形验证码、DuckDuckGo/Brave/Mojeek 也会弹验证码，都不用；被拦就换下一个，不绕过）。
// - DeepSeek 返回 401/403 时记住「key 失效」30 分钟，期间直接跳过，不再每次白等一次；
//   错误信息里不带 key（连服务端回显的打码片段也不带）。换 key 后（key 的指纹变了）立刻恢复。
//
// 安全边界：
// - API key 只发往**校验过**的 HTTPS 端点：必须是 https、必须解析到公网地址
//   （防止把 key 发到 localhost/内网），且禁止跟随重定向（`redirect: error`）。
// - key 永远不写日志、不进错误信息、不进返回结果。
// - 响应体有大小上限；请求有总超时；查询词在 MCP 层已清洗。
// - Bing / 百度 / 搜狗都走 safe-fetch（SSRF 防护 + 多地址故障切换）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import crypto from 'node:crypto';
import { URL } from 'node:url';
import YAML from 'js-yaml';
import { resolveSafeAddresses, safeFetch } from './safe-fetch.js';

const DEFAULT_BASE_URL = 'https://api.deepseek.com/anthropic/v1';
const DEFAULT_MODEL = 'deepseek-v4-flash';
const DEFAULT_API_VERSION = '2023-06-01';
const DEFAULT_API_KEY_ENV = 'DEEPSEEK_API_KEY';
const DEFAULT_TIMEOUT_MS = 35000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 64;
// Anthropic 兼容响应里文本块/结果块都可能有；这里只要结构化结果。
const SEARCH_TOOL_TYPE = 'web_search_20250305';
// 2026-10-30：DeepSeek 返回 401/403（key 失效）后跳过的时长；兜底每个搜索引擎的单次时限；搜索结果页读取上限（搜狗的页面有 500KB，百度手机版约 2.4MB）。
const KEY_BAD_COOLDOWN_MS = 30 * 60 * 1000;
const ENGINE_TIMEOUT_MS = 15000;
const SEARCH_PAGE_LIMIT = 700000;
// 兜底引擎的先后顺序（auto 模式下 DeepSeek 不可用时按这个顺序一个个试）。
// 2026-10-30：搜狗中文很好，但连着查几句就会要求验证；必应国际版约一半会答非所问（见相关性检查）；
// 老大要求用百度（只有手机版页面能直接读）。所以 百度 → 搜狗 → 必应。
export const ENGINE_NAMES = Object.freeze(['baidu', 'sogou', 'bing']);
const ENGINE_LABELS = { bing: '必应', baidu: '百度', sogou: '搜狗' };

const defaultConfig = Object.freeze({
  provider: 'auto',
  fallbacks: ENGINE_NAMES,
  apiKey: '',
  apiKeyEnv: DEFAULT_API_KEY_ENV,
  baseURL: '',
  model: DEFAULT_MODEL,
  maxUses: 5,
  maxTokens: 4096,
  maxResults: 8,
  timeoutMs: DEFAULT_TIMEOUT_MS
});

function num(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** 读取 config.json 里的 webSearch 段（不存在就用默认值）。 */
export function loadSearchConfig(root) {
  let file = {};
  try {
    const text = fs.readFileSync(path.join(root, 'config.json'), 'utf8');
    file = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {}
  const raw = file?.webSearch && typeof file.webSearch === 'object' && !Array.isArray(file.webSearch) ? file.webSearch : {};
  const provider = raw.provider === 'deepseek' || ENGINE_NAMES.includes(raw.provider) ? raw.provider : 'auto';
  // 兜底顺序可以在 config.json 的 webSearch.fallbacks 里改（数组，写引擎名）；写错的名字忽略，写空就用默认顺序。
  const fallbacks = Array.isArray(raw.fallbacks)
    ? [...new Set(raw.fallbacks.filter((x) => ENGINE_NAMES.includes(x)))]
    : [];
  return {
    ...defaultConfig,
    provider,
    fallbacks: fallbacks.length ? fallbacks : [...ENGINE_NAMES],
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    apiKeyEnv: typeof raw.apiKeyEnv === 'string' && raw.apiKeyEnv.trim() ? raw.apiKeyEnv.trim() : DEFAULT_API_KEY_ENV,
    baseURL: typeof raw.baseURL === 'string' ? raw.baseURL.trim().replace(/\/+$/, '') : '',
    model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : DEFAULT_MODEL,
    maxUses: num(raw.maxUses, defaultConfig.maxUses, 1, 5),
    maxTokens: num(raw.maxTokens, defaultConfig.maxTokens, 256, 8192),
    maxResults: num(raw.maxResults, defaultConfig.maxResults, 1, 20),
    timeoutMs: num(raw.timeoutMs, defaultConfig.timeoutMs, 5000, 120000)
  };
}

/** DSH home：与 dsh-client 的判定保持一致（`DSH_HOME` 优先）。 */
export function resolveDshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

/**
 * 从 DSH 的凭据文件里取 key。
 * 结构：`refs: { <名称>: <明文值> }`（实测；不是记录 id）。只看指定 ref，绝不遍历其它凭据。
 */
export function readDshCredential(ref) {
  const name = String(ref ?? '').trim();
  if (!name) return '';
  try {
    const doc = YAML.load(fs.readFileSync(path.join(resolveDshHome(), '.credentials.yaml'), 'utf8'));
    const value = doc?.refs?.[name];
    return typeof value === 'string' ? value.trim() : '';
  } catch {
    return '';
  }
}

/**
 * 所有能找到的 DeepSeek key，按优先级排好、去掉重复值：[{ key, source }]。
 * 2026-10-30：同一个名字可能同时存在于「环境变量」（进程启动时带进来，之后不会变）和「DSH 凭据文件」
 * （每次搜索都现读，换 key 立刻生效）。环境变量那把过期、凭据文件里已经换成新的时，只试第一把会一直 401；
 * 所以第一把被判失效后接着试下一把不一样的。
 */
export function resolveSearchApiKeys(config) {
  const out = [];
  const add = (key, source) => {
    const k = String(key ?? '').trim();
    if (k && !out.some((item) => item.key === k)) out.push({ key: k, source });
  };
  add(config?.apiKey, 'config');
  const envName = String(config?.apiKeyEnv || DEFAULT_API_KEY_ENV);
  add(process.env[envName], 'env');
  add(readDshCredential(envName), 'dsh-credentials');
  return out;
}

/** 解析搜索用的 DeepSeek key；返回 { key, source } —— key 只在这里出现，不落日志。 */
export function resolveSearchApiKey(config) {
  const literal = String(config?.apiKey ?? '').trim();
  if (literal) return { key: literal, source: 'config' };
  const envName = String(config?.apiKeyEnv || DEFAULT_API_KEY_ENV);
  const fromEnv = String(process.env[envName] ?? '').trim();
  if (fromEnv) return { key: fromEnv, source: 'env' };
  const fromDsh = readDshCredential(envName);
  if (fromDsh) return { key: fromDsh, source: 'dsh-credentials' };
  return { key: '', source: 'none' };
}

function normalizeSearchUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  // DeepSeek 的结果 URL 会带 `#1` 这类"第几条"的锚点（不是页面真实片段），去掉更干净；
  // 但真实的 `#section` 也可能有意义，所以只去纯数字锚点。
  const cleaned = s.replace(/#\d+$/, '');
  try {
    const url = new URL(cleaned);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    if (url.username || url.password) return '';
    return url.toString();
  } catch {
    return '';
  }
}

/** 把 Anthropic Messages 响应映射成统一结果（参照 dsh-web-search-deepseek 的实现）。 */
export function mapDeepSeekResponse(response, maxResults = 8) {
  const blocks = Array.isArray(response?.content) ? response.content : [];
  const resultBlocks = blocks.filter((block) => block?.type === 'web_search_tool_result');
  if (!resultBlocks.length) {
    throw Object.assign(new Error('DeepSeek 没有返回 web_search_tool_result（可能未触发联网搜索）'), { code: 'NO_RESULT_BLOCK' });
  }
  const snippets = new Map();
  for (const block of blocks) {
    if (block?.type !== 'text') continue;
    for (const cite of block.citations ?? []) {
      const url = normalizeSearchUrl(cite?.url);
      if (!url || snippets.has(url)) continue;
      const text = String(cite?.cited_text ?? '').trim();
      if (text) snippets.set(url, text);
    }
  }
  const seen = new Set();
  const results = [];
  for (const block of resultBlocks) {
    for (const item of block?.content ?? []) {
      if (item?.type !== 'web_search_result') continue;
      const url = normalizeSearchUrl(item.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const title = String(item.title ?? '').trim().slice(0, 200);
      const snippet = String(snippets.get(url) ?? '').trim().slice(0, 500);
      results.push({
        title,
        url,
        ...(snippet ? { snippet } : {}),
        ...(item.page_age ? { publishedAt: String(item.page_age).slice(0, 40) } : {})
      });
      if (results.length >= maxResults) return results;
    }
  }
  return results;
}

/** 校验搜索端点：https + 公网地址。返回 { url, addresses }。 */
async function validateSearchEndpoint(baseURL) {
  let url;
  try {
    url = new URL(String(baseURL ?? '').trim());
  } catch {
    throw new Error('webSearch.baseURL 无效');
  }
  if (url.protocol !== 'https:') throw new Error('webSearch.baseURL 必须是 https（API key 只能发给加密端点）');
  if (url.username || url.password) throw new Error('webSearch.baseURL 不能包含凭据');
  const addresses = await resolveSafeAddresses(url.hostname);
  return { url, addresses };
}

/**
 * 向搜索端点 POST JSON（单个已校验地址）。
 * 不复用 safeFetch（它只做 GET）：这里需要 POST、禁止重定向，并把 key 只交给校验过的地址。
 * 网络层失败（连接/超时/中断）由 postJson() 换地址重试；HTTP 状态是结果，不在这里重试。
 */
function postJsonOnce(url, address, { headers, body, timeoutMs, maxBytes = MAX_RESPONSE_BYTES }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let req;
    let response;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      const error = new Error(`联网搜索请求超时（${Math.round(timeoutMs / 1000)}s）`);
      finish(error);
      req?.destroy(error);
      response?.destroy();
    }, timeoutMs);
    try {
      req = https.request({
        hostname: address,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          ...headers,
          host: url.host,
          'content-length': Buffer.byteLength(body)
        },
        // 证书校验用真实域名（SNI/Host 与站点一致），连接目标才是固定 IP。
        servername: url.hostname,
        rejectUnauthorized: true,
        timeout: timeoutMs
      }, (res) => {
        response = res;
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          finish(new Error(`联网搜索端点返回重定向（HTTP ${status}），已拒绝跟随`));
          res.destroy();
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          if (settled) return;
          size += chunk.length;
          if (size > maxBytes) {
            finish(new Error('联网搜索响应体过大，已中止'));
            res.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', (error) => finish(error));
        res.on('aborted', () => finish(new Error('联网搜索响应中断')));
        res.on('close', () => { if (!res.complete) finish(new Error('联网搜索响应中断')); });
        res.on('end', () => {
          if (settled) return;
          const text = Buffer.concat(chunks).toString('utf8');
          finish(null, { status, text });
        });
      });
      req.on('timeout', () => {
        const error = new Error(`联网搜索请求超时（${Math.round(timeoutMs / 1000)}s）`);
        finish(error);
        req.destroy(error);
        response?.destroy();
      });
      req.on('error', (error) => finish(error));
      req.end(body);
    } catch (error) {
      finish(error);
      req?.destroy();
    }
  });
}

/** 依次尝试前两个已校验地址（同一失败形态：DNS 先给 IPv6、本机没有 IPv6 出口）。 */
async function postJson(url, addresses, options) {
  const list = (Array.isArray(addresses) ? addresses : [addresses]).filter(Boolean);
  if (!list.length) throw new Error('没有任何可用地址');
  const deadline = Date.now() + options.timeoutMs;
  const attempts = Math.min(list.length, 2);
  let lastError = null;
  for (let i = 0; i < attempts; i += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 500) break;
    const budget = attempts === 1 ? options.timeoutMs : Math.min(remaining, Math.ceil(options.timeoutMs / 2));
    try {
      return await postJsonOnce(url, list[i], { ...options, timeoutMs: budget });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('联网搜索请求失败');
}

// ── DeepSeek「key 失效」记忆（2026-10-30）──────────────────────────────────────
// 昨晚那把 key 失效后，每次搜索都先白等一次 401 才退到兜底。现在收到 401/403 就记下来，
// 30 分钟内直接跳过。记的是 key 的指纹（sha256 前 12 位，只在内存里，不落日志不进结果），
// 不是 key 本身：换了新 key（环境变量重启生效、或 DSH 凭据文件/config 改了，下一次搜索就会读到）
// 指纹对不上，立刻恢复尝试，不用等满 30 分钟。
const deepseekKeyBad = new Map(); // key 的指纹 -> 冷却到的毫秒时间戳（可能同时有好几把：环境变量那把、凭据文件那把）

function keyFingerprint(key) {
  return crypto.createHash('sha256').update(String(key ?? '')).digest('hex').slice(0, 12);
}

/** 记下「这把 key 失效」；返回 true 表示是新记下的（调用方据此只写一次日志）。 */
export function markDeepseekKeyBad(key, now = Date.now()) {
  const fp = keyFingerprint(key);
  const fresh = !((deepseekKeyBad.get(fp) ?? 0) > now);
  deepseekKeyBad.set(fp, now + KEY_BAD_COOLDOWN_MS);
  return fresh;
}

/** 这把 key 还在「失效」冷却期里吗？返回剩余毫秒数（0 = 可以试）。 */
export function deepseekKeyCooldown(key, now = Date.now()) {
  if (!key) return 0;
  const fp = keyFingerprint(key);
  const until = deepseekKeyBad.get(fp) ?? 0;
  if (until <= now) { deepseekKeyBad.delete(fp); return 0; }
  return until - now;
}

export function resetDeepseekKeyState() {
  deepseekKeyBad.clear();
}

/** 从要回显的文字里去掉 key 和类似 key 的片段（服务端 401 会回显打码后的 key）。 */
export function redactSecrets(text, key = '') {
  let out = String(text ?? '');
  if (key) out = out.split(key).join('***');
  return out
    .replace(/sk-[A-Za-z0-9_\-*.]{4,}/g, 'sk-***')
    .replace(/\*{3,}[A-Za-z0-9]{2,}/g, '***');
}

/** 「key 失效」的统一说法：写给女儿看的，告诉她下一步可以怎么办（不带技术细节，不带 key）。 */
function keyInvalidError(status) {
  return Object.assign(
    new Error(`DeepSeek 搜索用的 key 失效了${status ? `（HTTP ${status}）` : ''}，可以跟老大说一声，换一把新的就好`),
    { code: 'KEY_INVALID', status: status || 0 }
  );
}

/** 把 DeepSeek 的非 2xx 回应变成错误。401/403 = key 无效：不回显服务端的话（里面可能有打码的 key）。 */
export function deepseekHttpError(status, text, key = '') {
  if (status === 401 || status === 403) return keyInvalidError(status);
  let detail = '';
  try {
    const parsed = JSON.parse(text);
    const message = typeof parsed?.error === 'string' ? parsed.error : parsed?.error?.message ?? parsed?.message;
    if (typeof message === 'string') detail = redactSecrets(message, key).slice(0, 200);
  } catch {}
  return Object.assign(
    new Error(`DeepSeek 搜索接口 HTTP ${status}${detail ? `：${detail}` : ''}`),
    { code: 'HTTP_ERROR', status }
  );
}

/**
 * DeepSeek 原生联网搜索。失败时抛出带稳定 code 的错误，由调用方决定是否回退。
 * 有好几把 key 时（环境变量 / 凭据文件）：冷却期里的跳过，被判失效就接着试下一把，全都失效才报 KEY_INVALID。
 */
export async function deepseekSearch(query, config = defaultConfig) {
  const keys = resolveSearchApiKeys(config);
  if (!keys.length) {
    throw Object.assign(new Error('没有可用的 DeepSeek API key'), { code: 'NO_KEY' });
  }
  const usable = keys.filter((item) => deepseekKeyCooldown(item.key) === 0);
  if (!usable.length) throw keyInvalidError(401);
  let lastError;
  for (const { key, source } of usable) {
    try {
      return await deepseekSearchWithKey(query, config, key, source);
    } catch (error) {
      lastError = error;
      if (error?.code !== 'KEY_INVALID') throw error;
    }
  }
  throw lastError;
}

async function deepseekSearchWithKey(query, config, key, source) {
  const baseURL = config.baseURL || process.env.DEEPSEEK_SEARCH_BASE_URL || DEFAULT_BASE_URL;
  const { url, addresses } = await validateSearchEndpoint(baseURL);
  const endpoint = new URL(`${url.toString().replace(/\/+$/, '')}/messages`);
  const body = JSON.stringify({
    model: config.model || DEFAULT_MODEL,
    max_tokens: config.maxTokens || defaultConfig.maxTokens,
    messages: [{
      role: 'user',
      content: [{ type: 'text', text: `Perform a web search for the query: ${query}` }]
    }],
    tools: [{
      type: SEARCH_TOOL_TYPE,
      name: 'web_search',
      max_uses: config.maxUses || defaultConfig.maxUses
    }]
  });
  const response = await postJson(endpoint, addresses, {
    headers: {
      'x-api-key': key,
      authorization: `Bearer ${key}`,
      'anthropic-version': DEFAULT_API_VERSION,
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'qq-bridge-web-search/0.2.0'
    },
    body,
    timeoutMs: config.timeoutMs || DEFAULT_TIMEOUT_MS
  });
  if (response.status < 200 || response.status >= 300) {
    // 只回显 HTTP 状态与主体里的简短错误（已去掉 key 片段），绝不拼接请求头（里面是 key）。
    if (response.status === 401 || response.status === 403) {
      // 2026-10-30：key 失效。记 30 分钟，期间不再请求；日志只写一次，给妈妈/老大看换 key 的位置（不含 key）。
      if (markDeepseekKeyBad(key)) {
        const envName = String(config?.apiKeyEnv || DEFAULT_API_KEY_ENV);
        // 这把 key 是从哪儿读到的，就在哪儿换（只说位置，不带值）。注意：桥接根目录的 .env 不在这条路上（只有抖音插件读它）。
        const where = source === 'config' ? 'config.json 的 webSearch.apiKey'
          : source === 'env' ? `环境变量 ${envName}`
          : `DSH 的凭据（${envName}，在 DSH 的模型/密钥设置里换）`;
        try {
          process.stderr.write(`[web-search] DeepSeek 搜索 key 无效（HTTP ${response.status}），30 分钟内跳过。这把 key 来自${where}，换一把新的就好。\n`);
        } catch {}
      }
    }
    throw deepseekHttpError(response.status, response.text, key);
  }
  let parsed;
  try {
    parsed = JSON.parse(response.text);
  } catch {
    throw Object.assign(new Error('DeepSeek 搜索接口返回了无法解析的响应'), { code: 'BAD_BODY' });
  }
  return mapDeepSeekResponse(parsed, config.maxResults || defaultConfig.maxResults);
}

function decodeEntities(text) {
  return String(text ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    // 2026-10-30：搜索词高亮（<em>/<b>）和注释不能换成空格，不然中文词会被拆开（「泽野 弘之」）
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(?:em|b|strong|mark|i)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickTag(block, tag) {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  return match ? decodeEntities(match[1]) : '';
}

/** Bing 的 RSS 结果（比 HTML 页面稳定：没有 JS、结构固定）。 */
export function parseBingRss(xml, maxResults = 8) {
  const results = [];
  const seen = new Set();
  for (const match of String(xml ?? '').matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = match[1];
    const url = normalizeSearchUrl(pickTag(block, 'link'));
    if (!url || seen.has(url)) continue;
    const title = pickTag(block, 'title').slice(0, 200);
    const snippet = pickTag(block, 'description').slice(0, 500);
    seen.add(url);
    results.push({ title: title || url, url, ...(snippet ? { snippet } : {}) });
    if (results.length >= maxResults) break;
  }
  return results;
}

/** Bing 的 HTML 结果页（RSS 不可用时的兜底，保持旧实现的解析口径）。 */
export function parseBingHtml(html, maxResults = 8) {
  const results = [];
  const seen = new Set();
  const blocks = String(html ?? '').split('<li class="b_algo"').slice(1);
  for (const block of blocks) {
    const hrefMatch = block.match(/<a[^>]+href="(https?:\/\/[^"]+)"/i);
    if (!hrefMatch) continue;
    const url = normalizeSearchUrl(decodeEntities(hrefMatch[1]));
    if (!url || seen.has(url)) continue;
    const titleMatch = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const title = titleMatch ? decodeEntities(titleMatch[1]).slice(0, 200) : '';
    const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = snippetMatch ? decodeEntities(snippetMatch[1]).slice(0, 500) : '';
    seen.add(url);
    results.push({ title: title || url, url, ...(snippet ? { snippet } : {}) });
    if (results.length >= maxResults) break;
  }
  return results;
}

// ── 相关性检查（2026-10-30）──────────────────────────────────────────────────────
// 必应的 RSS 偶尔会给一屏跟搜索词毫无关系的结果（实测：同一句话重复请求，有时对有时错；
// 例如搜「泽野弘之」回过一屏知乎问答）。拿到结果后做一个很宽松的检查：搜索词里的片段
// （英文单词、中文相邻两个字）至少出现在三分之一的结果里（标题/摘要/网址），对不上就当这个引擎这次没答好。
// 这些词太泛，光靠它们对上不算数。
const GENERIC_TERMS = new Set([
  '歌词', '怎么', '什么', '如何', '为什么', '是谁', '教程', '官网', '下载', '在线', '免费', '最新', '哪里', '有没',
  'the', 'and', 'for', 'what', 'how', 'is', 'of', 'to', 'in', 'on', 'lyrics', 'download', 'free', 'online'
]);

/** 把搜索词拆成用来对照的片段：英文/数字单词 + 中文相邻两字（单字的中文词保留单字）。 */
export function queryTerms(query) {
  const text = String(query ?? '').toLowerCase();
  const terms = new Set();
  for (const word of text.match(/[a-z0-9][a-z0-9._+#-]*/g) ?? []) {
    if (word.length >= 2 && !GENERIC_TERMS.has(word)) terms.add(word);
  }
  for (const run of text.match(/[㐀-鿿]+/g) ?? []) {
    if (run.length === 1) { terms.add(run); continue; }
    for (let i = 0; i + 1 < run.length; i += 1) {
      const gram = run.slice(i, i + 2);
      if (!GENERIC_TERMS.has(gram)) terms.add(gram);
    }
  }
  return [...terms];
}

/** 这批结果跟搜索词对得上吗？没有可对照的片段（搜索词全是泛词）时一律放行。 */
export function resultsRelevant(query, results) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return false;
  const terms = queryTerms(query);
  if (!terms.length) return true;
  let hits = 0;
  for (const item of list) {
    let url = String(item?.url ?? '');
    try { url = decodeURIComponent(url); } catch {}
    const haystack = `${item?.title ?? ''} ${item?.snippet ?? ''} ${url}`.toLowerCase();
    if (terms.some((term) => haystack.includes(term))) hits += 1;
  }
  return hits >= Math.max(1, Math.floor(list.length / 3));
}

// ── 抓搜索页的公共部分 ────────────────────────────────────────────────────────────
function withDeadline(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}等太久了（${Math.round(ms / 1000)}s）`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * 取一个搜索结果页。deps.fetchPage 可注入（测试用，不连网）；默认走 safe-fetch。
 * fetchOptions：{ userAgent, maxChars, timeoutMs }，百度手机版要用（手机 UA、页面更大）。
 */
function getPage(url, deps, fetchOptions = {}) {
  const { maxChars = SEARCH_PAGE_LIMIT, ...rest } = fetchOptions;
  const fetcher = typeof deps?.fetchPage === 'function' ? deps.fetchPage : (u, o) => safeFetch(u, maxChars, o);
  return Promise.resolve(fetcher(url, rest));
}

/**
 * 回来的是验证码/拦截页吗？只用来给出清楚的原因（然后换下一个引擎），不做任何绕过。
 * 只看状态码、跳转后的「域名+路径」（不看查询串：搜「verify」不该被当成拦截），
 * 标题只在一条结果都没解析出来时才看（搜「验证码」的结果页标题里也有这三个字）。
 */
export function looksBlocked(res, { noResults = false } = {}) {
  const status = Number(res?.statusCode) || 0;
  if (status === 403 || status === 429 || status === 503) return true;
  let where = '';
  try { const u = new URL(String(res?.url ?? '')); where = `${u.hostname}${u.pathname}`; } catch {}
  if (/antispider|captcha|\/sorry\/|\/verify|wappass/i.test(where)) return true;
  if (!noResults) return false;
  const head = String(res?.body ?? '').slice(0, 6000);
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head) || [])[1] || '';
  return /验证码|安全验证|人机验证|异常流量|captcha|are you a robot|unusual traffic/i.test(title);
}

function blockedError(label) {
  return Object.assign(new Error(`${label}要先过验证，这次没拿到结果`), { code: 'BLOCKED' });
}

// ── 必应 ─────────────────────────────────────────────────────────────────────────
/**
 * 2026-10-30：`cn.bing.com/search` 现在会 301 到 `www.bing.com/?q=...`（首页，不是搜索页），
 * 以前的解析因此永远 0 条。直接走 `www.bing.com/search`；`cc=CN`、`mkt` 这些国家/市场参数不带
 * （实测带上之后更容易拿到跟搜索词无关的结果）。
 */
export function bingSearchUrl(query, { rss = true } = {}) {
  const url = new URL('https://www.bing.com/search');
  url.searchParams.set('q', query);
  if (rss) url.searchParams.set('format', 'rss');
  url.searchParams.set('setlang', 'zh-hans');
  return url.toString();
}

function assertBingSearchPage(res) {
  let pathname = '';
  try { pathname = new URL(res.url).pathname; } catch {}
  if (pathname !== '/search') throw new Error(`必应把搜索转到了别的页面（${pathname || '未知'}），没有拿到结果页`);
}

/** 必应搜索（RSS 优先，HTML 兜底；结果跟搜索词对不上时同一种再试一次——必应偶尔会答非所问）。 */
export async function bingSearch(query, config = defaultConfig, deps = {}) {
  const maxResults = config.maxResults || defaultConfig.maxResults;
  let weak = [];
  let lastError = null;
  for (const rss of [true, true, false, false]) {
    try {
      const res = await getPage(bingSearchUrl(query, { rss }), deps);
      if (looksBlocked(res)) throw blockedError('必应');
      if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`必应搜索 HTTP ${res.statusCode}`);
      assertBingSearchPage(res);
      const results = rss ? parseBingRss(res.body, maxResults) : parseBingHtml(res.body, maxResults);
      if (!results.length) {
        if (looksBlocked(res, { noResults: true })) throw blockedError('必应');
        continue;
      }
      if (resultsRelevant(query, results)) return results;
      if (!weak.length) weak = results;
    } catch (error) {
      lastError = error;
      if (error?.code === 'BLOCKED') break;
    }
  }
  if (weak.length) return weak;
  if (lastError) throw lastError;
  return [];
}

// ── 百度（手机版）─────────────────────────────────────────────────────────────────
// 2026-10-30 实测：电脑版 www.baidu.com/s 会直接转到 wappass 图形验证码，读不了；
// 手机版 m.baidu.com/s?word=... 配手机 UA 返回 200，页面约 2.5MB（结果块在 1.3MB 之后，所以读取上限要放大）。
export const BAIDU_MOBILE_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36';
const BAIDU_PAGE_LIMIT = 4000000;

export function baiduSearchUrl(query) {
  const url = new URL('https://m.baidu.com/s');
  url.searchParams.set('word', query);
  return url.toString();
}

/** 开始标签的结尾（跳过引号里的 > ）；找不到返回 -1。 */
function openingTagEnd(s) {
  let quote = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '>') return i + 1;
  }
  return -1;
}

function tagAttr(tag, name) {
  const m = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? '') : '';
}

// 百度结果块：不是网页结果的卡片（推荐列表、百看导流），不收。
const BAIDU_SKIP_TPL = /recommend_list|baikan_index/i;
// 广告：广告容器（div）的 class（ec_wise_ad / ec_ad_results / ec_r*）或投放位 data-placeid；块里有「广告」角标；
// 块的 tpl 是广告类；真实地址是百度广告跳转。
const BAIDU_AD_WRAP = /class=["'][^"']*\bec_(?:wise_ad|ad_results|r\w*)\b|\bdata-placeid=|\bec-material/i;
const BAIDU_AD_MARK = /\bdata-placeid=|\bec-material|>\s*广告\s*</i;
const BAIDU_AD_TPL = /^ec_|^lego|^wise_ad|^bd_?ad|(?:^|_)ad(?:_|$)/i;
const BAIDU_AD_URL = /^https?:\/\/(?:(?:www\.)?baidu\.com\/(?:baidu\.php|adrc\.php)|(?:cpro|pos|eclick|e)\.baidu\.com\/)/i;

/** 真实地址在结果块开头标签的 data-log 里（JSON 的 mu 字段）；rl-link-href 只是百度自己的跳转链接，不用。 */
function baiduRealUrl(tag) {
  const raw = decodeEntities(tagAttr(tag, 'data-log'));
  if (!raw) return '';
  let mu = '';
  try { mu = String(JSON.parse(raw)?.mu ?? ''); } catch { mu = (/"mu"\s*:\s*"([^"]*)"/.exec(raw) || [])[1] || ''; }
  return normalizeSearchUrl(mu);
}

/** 结果块的范围：从开头标签之后起，数 div 的层数，找到和 c-result 配对的 </div> 的结尾；配不上返回 -1。 */
function divBlockEnd(body) {
  const re = /<(\/?)div\b/gi;
  let depth = 1;
  let m;
  while ((m = re.exec(body))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) {
      const close = body.indexOf('>', m.index);
      return close < 0 ? -1 : close + 1;
    }
  }
  return -1;
}

/**
 * 扫一段「块与块之间」的内容里的 div 开关，更新「现在在哪些容器里面」的栈（每层记一个：是不是广告容器）。
 * 广告容器常常把 c-result 包在里面：开头标签落在前面的间隙里，到块结束之后才关上。
 */
function trackDivs(stack, gap) {
  const re = /<(\/?)div\b[^>]*>/gi;
  let m;
  while ((m = re.exec(gap))) {
    if (m[1]) stack.pop();
    else stack.push(BAIDU_AD_WRAP.test(m[0]));
  }
}

/**
 * 百度手机版结果页：每条是 `<div class="c-result result" ... data-log='{"mu":"真实地址",...}'>`，
 * 标题在块里第一个 h3，摘要在 `summary-text` 的 span（或 cos-line-clamp-2/3 的 div）里。
 * 没有真实地址的块（人物卡片之类的小组件）、推荐/导流卡片、广告块、重复地址都跳过。
 *
 * 广告判断：①块的 tpl 是广告类、真实地址是百度广告跳转、块里有「广告」角标或投放位标记；
 * ②块还在某个广告容器里面（容器的开头标签在前面的间隙里、到这一块之后才关上）。
 * 块自己的范围按 div 配对算出来，所以：很短的正常结果不会被后面紧跟的广告容器连累，
 * 已经关上的广告容器、上一块的「广告」角标也不会连累后面的正常结果。
 */
export function parseBaiduHtml(html, maxResults = 8) {
  const results = [];
  const seen = new Set();
  const parts = String(html ?? '').split(/<div\s+class="c-result result/);
  const stack = []; // 块外面的容器栈
  let gap = (parts[0] ?? '').slice(-4000); // 上一块结束到这一块开始之间的内容（第一块前面只看最后一小段）
  for (let i = 1; i < parts.length && results.length < maxResults; i += 1) {
    trackDivs(stack, gap);
    gap = '';
    const raw = `class="c-result result${parts[i]}`; // 切分时吃掉了开头，补回来，引号才配得上
    const end = openingTagEnd(raw);
    if (end < 0) continue;
    const tag = raw.slice(0, end);
    const rest = raw.slice(end).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '');
    const blockEnd = divBlockEnd(rest);
    const body = blockEnd < 0 ? rest : rest.slice(0, blockEnd);
    if (blockEnd >= 0) gap = rest.slice(blockEnd);
    if (stack.includes(true)) continue;
    const tpl = tagAttr(tag, 'tpl');
    if (BAIDU_SKIP_TPL.test(tpl) || BAIDU_AD_TPL.test(tpl) || BAIDU_AD_MARK.test(tag + body) || BAIDU_AD_WRAP.test(tag + body)) continue;
    const url = baiduRealUrl(tag);
    if (!url || BAIDU_AD_URL.test(url) || seen.has(url)) continue;
    const h3 = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(body);
    const title = h3 ? decodeEntities(h3[1]).slice(0, 200) : '';
    if (!title) continue;
    const desc = /<span\b[^>]*class="[^"]*summary-text[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(body)
      || /<div\b[^>]*class="[^"]*(?:cos-line-clamp-[23]|c-line-clamp[23]|c-abstract)[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(body);
    const snippet = desc ? decodeEntities(desc[1]).slice(0, 500) : '';
    seen.add(url);
    results.push({ title, url, ...(snippet ? { snippet } : {}) });
  }
  return results;
}

/**
 * 百度搜索。被要求验证 = 被跳到 wappass（或 403/429/503），或者一条结果都解析不出来（页面结构变了或给的是验证页）。
 * 这两种都按「要先过验证」处理：让上一层歇 10 分钟，不做任何绕过验证的事。
 */
export async function baiduSearch(query, config = defaultConfig, deps = {}) {
  const maxResults = config.maxResults || defaultConfig.maxResults;
  const res = await getPage(baiduSearchUrl(query), deps, { userAgent: BAIDU_MOBILE_UA, maxChars: BAIDU_PAGE_LIMIT, timeoutMs: ENGINE_TIMEOUT_MS });
  if (looksBlocked(res)) throw blockedError('百度');
  if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`百度搜索 HTTP ${res.statusCode}`);
  const results = parseBaiduHtml(res.body, maxResults);
  if (!results.length) throw blockedError('百度');
  return results;
}

// ── 搜狗 ─────────────────────────────────────────────────────────────────────────
export function sogouSearchUrl(query) {
  const url = new URL('https://www.sogou.com/web');
  url.searchParams.set('query', query);
  return url.toString();
}

/**
 * 搜狗结果页：每条是 `<div class="vrwrap">`，标题在 `h3.vr-title`；
 * 标题链接是 `/link?url=...` 的跳转（要脚本才会跳），真实地址在同一块里的 `data-url`。
 * 找不到真实地址的块（多是脚本渲染的小组件）直接跳过，不把跳转链接当网址给出去。
 */
export function parseSogouHtml(html, maxResults = 8) {
  const results = [];
  const seen = new Set();
  const blocks = String(html ?? '').split(/<div class="vrwrap[^"]*"[^>]*>/).slice(1);
  for (const raw of blocks) {
    const block = raw.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '');
    const h3 = /<h3[^>]*class="[^"]*vr-title[^"]*"[^>]*>([\s\S]*?)<\/h3>/i.exec(block);
    if (!h3) continue;
    const dataUrl = /\bdata-url="(https?:\/\/[^"]+)"/i.exec(block);
    const anchor = /<a\b[^>]*\bhref="(https?:\/\/[^"]+)"/i.exec(h3[0]);
    const url = normalizeSearchUrl(decodeEntities(dataUrl?.[1])) || normalizeSearchUrl(decodeEntities(anchor?.[1]));
    if (!url || seen.has(url)) continue;
    let host = '';
    try { host = new URL(url).hostname; } catch {}
    if (host === 'www.sogou.com') continue;
    const title = decodeEntities(h3[1]).slice(0, 200);
    const desc = /<p[^>]*class="[^"]*star-wiki[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(block)
      || /<div[^>]*class="[^"]*space-txt[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block)
      || /<p[^>]*class="[^"]*text-lightgray[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(block);
    const snippet = desc ? decodeEntities(desc[1]).slice(0, 500) : '';
    seen.add(url);
    results.push({ title: title || url, url, ...(snippet ? { snippet } : {}) });
    if (results.length >= maxResults) break;
  }
  return results;
}

export async function sogouSearch(query, config = defaultConfig, deps = {}) {
  const maxResults = config.maxResults || defaultConfig.maxResults;
  const res = await getPage(sogouSearchUrl(query), deps);
  const results = parseSogouHtml(res.body, maxResults);
  if (!results.length && looksBlocked(res, { noResults: true })) throw blockedError('搜狗');
  if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`搜狗搜索 HTTP ${res.statusCode}`);
  return results;
}

const ENGINE_FUNCTIONS = { bing: bingSearch, baidu: baiduSearch, sogou: sogouSearch };

// 哪个引擎要求验证了，就让它歇 30 分钟，不再去敲（不绕过验证，也不一直碰它）。10-30 实测百度约 35 分钟才恢复。
const ENGINE_BLOCK_COOLDOWN_MS = 30 * 60 * 1000;
const engineBlockedUntil = new Map(); // name -> 毫秒时间戳

export function resetEngineState() {
  engineBlockedUntil.clear();
}

/** 跑一个兜底引擎，带单次时限；要求验证的引擎记下来歇一阵。 */
async function runEngine(name, query, config, deps) {
  const label = ENGINE_LABELS[name];
  const until = engineBlockedUntil.get(name) ?? 0;
  if (until > Date.now()) {
    throw Object.assign(new Error(`${label}刚才要先过验证，先歇一会儿`), { code: 'COOLING' });
  }
  try {
    return await withDeadline(ENGINE_FUNCTIONS[name](query, config, deps), ENGINE_TIMEOUT_MS, label);
  } catch (error) {
    if (error?.code === 'BLOCKED') engineBlockedUntil.set(name, Date.now() + ENGINE_BLOCK_COOLDOWN_MS);
    throw error;
  }
}

const cache = new Map(); // `${provider}|${query}` -> { at, ttl, value }
const WEAK_CACHE_TTL_MS = 60 * 1000; // 空结果/对不上的结果只记 1 分钟：引擎偶尔答非所问，别让一次失手挡 5 分钟

export function clearSearchCache() {
  cache.clear();
}

function deepseekFailureReason(error) {
  if (error?.code === 'NO_KEY') return '未配置 DeepSeek 搜索凭据';
  if (error?.code === 'KEY_INVALID') return String(error.message);
  return `DeepSeek 搜索不可用：${error?.message ?? error}`;
}

/**
 * 自动模式：DeepSeek（key 有效时）→ 兜底引擎一个个试，第一个「有结果且对得上」的就用。
 * 引擎都没答好时，宁可把对不上的结果带着说明交出去，也不空手；一个都没连上才抛错。
 */
async function searchAuto(q, config, options, deps) {
  const reasons = [];
  let fallbackFrom;
  const doDeepSeek = options.deepseekSearch ?? deepseekSearch;
  try {
    const results = await doDeepSeek(q, config);
    if (results.length) return { value: { query: q, provider: 'deepseek', results }, ttl: CACHE_TTL_MS };
    reasons.push('DeepSeek 搜索这回没搜到结果');
  } catch (error) {
    reasons.push(deepseekFailureReason(error));
  }
  fallbackFrom = 'deepseek';

  const order = (Array.isArray(config.fallbacks) && config.fallbacks.length ? config.fallbacks : ENGINE_NAMES)
    .filter((name) => ENGINE_FUNCTIONS[name]);
  const failures = [];
  let weak = null;
  let emptyEngine = '';
  for (const name of order) {
    const label = ENGINE_LABELS[name];
    try {
      const results = await runEngine(name, q, config, deps);
      if (!results.length) {
        emptyEngine = emptyEngine || name;
        failures.push(`${label}没搜到结果`);
        continue;
      }
      if (resultsRelevant(q, results)) {
        const trail = [...reasons, ...failures].join('；');
        return {
          value: { query: q, provider: name, results, fallbackFrom, note: `${trail}，这回用的是${label}` },
          ttl: CACHE_TTL_MS
        };
      }
      failures.push(`${label}给的结果跟搜索词好像对不上`);
      if (!weak) weak = { name, results };
    } catch (error) {
      failures.push(`${label}用不了：${error?.message ?? error}`);
    }
  }
  const trail = [...reasons, ...failures].join('；');
  if (weak) {
    return {
      value: {
        query: q, provider: weak.name, results: weak.results, fallbackFrom,
        note: `${trail}。下面是${ENGINE_LABELS[weak.name]}给的，跟搜索词不太对得上，可以当参考，别全信`
      },
      ttl: WEAK_CACHE_TTL_MS
    };
  }
  if (emptyEngine) {
    // 至少有一个引擎正常回答了「没有」：交出空结果（外层会加「没有搜到结果」的说明）。
    return { value: { query: q, provider: emptyEngine, results: [], fallbackFrom, note: trail }, ttl: WEAK_CACHE_TTL_MS };
  }
  // 兜底引擎一个都没连上：两边的原因都带出来，否则调用方只会看到最后一个的错。
  throw new Error(trail);
}

/**
 * 统一入口：按配置选择 provider；`auto` 先试 DeepSeek（与 DSH 同源），
 * 不行就依次试 百度 → 搜狗 → 必应（不要 key）。也可以在 config.json 的 webSearch.provider 里直接指定某一个。
 * @returns {{query:string, provider:'deepseek'|'bing'|'baidu'|'sogou', results:object[], fallbackFrom?:string, note?:string}}
 */
export async function webSearch(query, options = {}) {
  const q = String(query ?? '').trim();
  if (!q) throw new Error('查询词为空');
  const config = { ...loadSearchConfig(options.root ?? process.cwd()), ...(options.config ?? {}) };
  const wanted = options.provider ?? config.provider;
  const cacheKey = `${wanted}|${q}|${config.maxResults}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < (cached.ttl ?? CACHE_TTL_MS)) return cached.value;
  const deps = { fetchPage: options.fetchPage };

  let value;
  let ttl = CACHE_TTL_MS;
  if (wanted === 'deepseek') {
    const doDeepSeek = options.deepseekSearch ?? deepseekSearch;
    value = { query: q, provider: 'deepseek', results: await doDeepSeek(q, config) };
  } else if (ENGINE_FUNCTIONS[wanted]) {
    const results = await runEngine(wanted, q, config, deps);
    value = { query: q, provider: wanted, results };
    if (!results.length) ttl = WEAK_CACHE_TTL_MS;
    else if (!resultsRelevant(q, results)) {
      value = { ...value, note: '这几条跟搜索词好像对不上，可以当参考，别全信' };
      ttl = WEAK_CACHE_TTL_MS;
    }
  } else {
    ({ value, ttl } = await searchAuto(q, config, options, deps));
  }
  // 空结果必须显式说明：以前直接返回 `results: []`，模型分不清「真没搜到」和
  // 「搜索接口静默失效」，会一直换关键词重试（issue #17）。现在给出可操作的下一步。
  // ⚠️ 这段必须在 `cache.set` **之前**：note 走的是「新建对象」而不是原地改，
  // 而缓存里存的是**引用**。反过来写（先缓存、后加 note）时，5 分钟内的重复查询会命中
  // 那个没有 note 的旧对象 —— 恰好是模型最容易开始重试的场景（同一句 query 连着问）。
  if (Array.isArray(value.results) && value.results.length === 0) {
    value = { ...value, note: [value.note, '没有搜到结果（可换个说法/加限定词；仍为空就不要再重复搜索）'].filter(Boolean).join('；') };
  }
  cache.set(cacheKey, { at: Date.now(), ttl, value });
  if (cache.size > CACHE_MAX_ENTRIES) {
    for (const key of [...cache.keys()].slice(0, cache.size - CACHE_MAX_ENTRIES)) cache.delete(key);
  }
  return value;
}
