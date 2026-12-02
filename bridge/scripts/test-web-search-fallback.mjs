// 联网搜索兜底的离线回归（2026-10-30 联网搜索修复）。
//
// 背景（真实故障，10-30 群聊）：小鲸鱼调 web_search 连着两回空结果 ——
//   1. DeepSeek 的 key 失效（401），每次搜索都先白等一次；
//   2. 退到 Bing 一个结果都没有：`cn.bing.com/search` 现在会 301 到 www.bing.com 的首页，解析出 0 条；
//      而且必应偶尔还会答非所问（给一屏毫不相干的结果）。
// 修复：Bing 改走 www.bing.com + 相关性检查；新增百度（手机版）/ 搜狗两个不要 key 的兜底（先做过 360，后来老大要求换成百度）；
//   DeepSeek 401 记 30 分钟；被要求验证的引擎歇 30 分钟（不绕过）。
//
// 本文件不访问网络：页面用 scripts/fixtures/web-search/ 里从真实结果页裁出来的样本，
// 抓取通过 webSearch 的 options.fetchPage 注入；DeepSeek 只测纯函数和「冷却中不发请求」。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  baiduSearch,
  baiduSearchUrl,
  BAIDU_MOBILE_UA,
  bingSearch,
  bingSearchUrl,
  clearSearchCache,
  deepseekHttpError,
  deepseekKeyCooldown,
  deepseekSearch,
  loadSearchConfig,
  looksBlocked,
  markDeepseekKeyBad,
  parseBaiduHtml,
  parseSogouHtml,
  queryTerms,
  redactSecrets,
  resetDeepseekKeyState,
  resetEngineState,
  resolveSearchApiKeys,
  resultsRelevant,
  sogouSearch,
  webSearch
} from '../src/web-search.js';

// 隔离：不读真实的 DSH 凭据文件和环境变量里的 key（否则测试会拿真 key 去敲 DeepSeek，也会因机器上 key 的状态不同而时好时坏）。
const ISOLATED_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-search-fallback-home-'));
process.env.DSH_HOME = ISOLATED_HOME;
delete process.env.DEEPSEEK_API_KEY;
process.on('exit', () => { try { fs.rmSync(ISOLATED_HOME, { recursive: true, force: true }); } catch {} });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(HERE, 'fixtures', 'web-search', name), 'utf8');
const HTML_BAIDU = fixture('baidu-sample.html');
const HTML_BAIDU_ADS = fixture('baidu-ad-sample.html');
const HTML_SOGOU = fixture('sogou-sample.html');

let failures = 0;
async function test(name, run) {
  resetDeepseekKeyState();
  resetEngineState();
  clearSearchCache();
  try { await run(); console.log('PASS', name); }
  catch (error) { failures++; console.error('FAIL', name, '—', error?.stack ?? error); }
}

const FAKE_KEY = 'sk-unit-test-0123456789abcdef'; // 只用于单元测试，不是真 key
const noKey = async () => { throw Object.assign(new Error('x'), { code: 'NO_KEY' }); };

const BING_GOOD_RSS = `<?xml version="1.0"?><rss><channel>
  <item><title>真希望雨能下不停 雨爱歌词</title><link>https://example.com/a</link><description>杨丞琳 雨爱 真希望雨能下不停</description></item>
  <item><title>雨爱 - 杨丞琳</title><link>https://example.com/b</link><description>歌词</description></item>
  <item><title>别的歌</title><link>https://example.com/c</link><description>真希望</description></item>
</channel></rss>`;
const BING_JUNK_RSS = `<?xml version="1.0"?><rss><channel>
  <item><title>中国人民解放军专业技术人才网</title><link>http://example.com/1</link><description>招考指南</description></item>
  <item><title>知乎 - 有问题，就会有答案</title><link>http://example.com/2</link><description>问答社区</description></item>
  <item><title>登录到 Canvas</title><link>http://example.com/3</link><description>学习管理平台</description></item>
</channel></rss>`;

/** 造一个按主机名分发页面的假 fetchPage，并记录抓过哪些地址。 */
function fakeFetch(handlers, log = []) {
  const calls = [];
  const fetchPage = async (url, options) => {
    const host = new URL(url).hostname;
    log.push(host);
    calls.push({ url, options });
    const handler = handlers[host];
    if (!handler) throw new Error(`测试里没有给 ${host} 准备页面`);
    const out = typeof handler === 'function' ? handler(url, log.length) : handler;
    return { url, statusCode: 200, body: '', ...out };
  };
  return { fetchPage, log, calls };
}

/** 按真实结果块的样子造一个最简的百度结果页（测试里需要「跟搜索词无关的一页」时用）。 */
function baiduBlocks(items) {
  return items.map(([title, url, snippet], i) => `<div class="c-result result" srcid='www_index' order='${i + 1}' tpl='www_index' data-log='{"fm":"alop","order":${i + 1},"mu":"${url}"}' nr='1'><div class="c-result-content"><article class="cosc-card"><section class="cosc-card-content"><h3 class="heading"><p class="cos-line-clamp-1">${title}</p></h3><div class="cos-line-clamp-3"><span class="summary-text_1">${snippet}</span></div></section></article></div></div>`).join('\n');
}
const baiduPage = (items) => `<html><head><title>百度</title></head><body><div id="results">${baiduBlocks(items)}</div></body></html>`;
const BAIDU_JUNK = baiduPage([
  ['今天北京天气 - 天气预报', 'https://www.tianqi.com/beijing/', '北京今日晴，最高 18 度'],
  ['北京未来 15 天天气', 'https://www.weather.com.cn/weather/101010100.shtml', '多云转晴'],
  ['空气质量实时查询', 'https://www.aqistudy.cn/', 'PM2.5 良']
]);

// ── 解析：百度 ───────────────────────────────────────────────────────────────────
await test('parseBaiduHtml：真实地址取自 data-log 的 mu、标题不被高亮标签拆开、两种摘要写法都能取、没地址和重复的块跳过', async () => {
  const results = parseBaiduHtml(HTML_BAIDU, 8);
  assert.equal(results.length, 5, `样本 8 个块，其中关系卡片（地址重复）、人物图卡和没有地址的小组件要跳过，实际 ${results.length}`);
  for (const r of results) {
    assert.match(r.url, /^https?:\/\//);
    assert.ok(r.title && r.title.length > 3);
    assert.ok(!/\s{2,}/.test(r.title), '标题里不该有连续空白');
    assert.ok(!r.title.includes('<') && !r.title.includes('&amp;'), '标题里不该留标签和实体');
  }
  assert.ok(results.some((r) => r.url === 'https://www.bilibili.com/video/BV1wXjnzxEUh'), 'B 站视频要取到 mu 里的真实地址');
  assert.ok(results.some((r) => r.url.startsWith('http://baike.baidu.com/item/')), '百科块');
  assert.ok(results.some((r) => r.title.includes('泽野弘之') && !r.title.includes('泽野 弘之')), '<em> 高亮不能把中文词拆开');
  assert.ok(results.some((r) => r.snippet && r.snippet.length > 10), '至少有带摘要的结果');
  const baike = results.find((r) => r.url.includes('baike.baidu.com'));
  assert.ok(baike.snippet.includes('日本作曲家'), 'cos-line-clamp 写法的摘要（百科块）要取到');
  const wb = results.find((r) => r.url.includes('weibo.com'));
  assert.ok(wb.snippet.length > 5, 'summary-text 写法的摘要要取到');
  assert.equal(new Set(results.map((r) => r.url)).size, results.length, '地址不重复');
  assert.equal(parseBaiduHtml(HTML_BAIDU, 1).length, 1, 'maxResults 必须生效');
  assert.deepEqual(parseBaiduHtml('<html>nothing</html>', 8), []);
  assert.deepEqual(parseBaiduHtml(null, 8), []);
});

await test('parseBaiduHtml 广告：几种写法的广告块都滤掉，夹在中间的正常结果一个不丢（含很短的块、紧挨广告容器的块）', async () => {
  const results = parseBaiduHtml(HTML_BAIDU_ADS, 20);
  assert.deepEqual(
    results.map((r) => r.url),
    [
      'https://normal-one.example.org/sawano',
      'https://normal-two.example.org/wiki', // 紧跟在广告容器（ec_wise_ad）后面
      'https://normal-three.example.org/music', // 紧跟在带「广告」角标的块后面
      'https://normal-four.example.org/short', // 很短，后面紧跟一个独立的广告容器
      'https://normal-five.example.org/design' // 广告容器已经关上；正文里出现「广告设计」不是广告
    ]
  );
  assert.ok(results.every((r) => !/advertiser|baidu\.php/.test(r.url)));
  assert.equal(parseBaiduHtml(HTML_BAIDU_ADS, 2).length, 2);
  // 广告容器里包着两个结果块：两个都是广告，容器后面的正常块照常收
  const twoInAd = `<div class="ec_wise_ad" data-placeid="9">${baiduBlocks([['广告甲', 'https://ad-a.example.com/', 'a'], ['广告乙', 'https://ad-b.example.com/', 'b']])}</div>${baiduBlocks([['正常的', 'https://ok.example.org/', 'ok']])}`;
  assert.deepEqual(parseBaiduHtml(twoInAd, 8).map((r) => r.url), ['https://ok.example.org/']);
  // 没有广告标记的页面，行为不变
  assert.equal(parseBaiduHtml(baiduPage([['a 泽野弘之', 'https://a.example.org/', 'x'], ['b', 'https://b.example.org/', 'y']]), 8).length, 2);
});

// ── 解析：搜狗 ──────────────────────────────────────────────────────────────────
await test('parseSogouHtml：用 data-url 取真实地址、去掉红字注释、没有真实地址的块直接跳过', async () => {
  const results = parseSogouHtml(HTML_SOGOU, 8);
  assert.equal(results.length, 3, `样本里 3 条网页结果（图片卡片和只有跳转链接的小组件要跳过），实际 ${results.length}`);
  assert.ok(!results.some((r) => r.url.includes('pic.sogou.com')), '图片垂类卡片不是网页结果，不收');
  for (const r of results) {
    assert.match(r.url, /^https?:\/\//);
    assert.ok(!r.url.includes('sogou.com/link'), `不能把搜狗的跳转链接当网址：${r.url}`);
    assert.ok(!r.title.includes('red_beg'), '红字注释要去掉');
  }
  assert.ok(!results.some((r) => r.title.includes('只有跳转链接')), '没有真实地址的块要跳过');
  assert.ok(results.some((r) => r.url.startsWith('https://www.bilibili.com/video/')));
  assert.ok(results.some((r) => r.title.includes('泽野弘之') && !r.title.includes('泽野 弘之')), '标题里的搜索词高亮不能拆词');
  assert.ok(results.some((r) => r.snippet && r.snippet.length > 10), '至少有带摘要的结果');
  assert.ok(results.every((r) => !r.url.includes('&amp;')), 'HTML 实体要解开');
  assert.equal(parseSogouHtml(HTML_SOGOU, 2).length, 2);
  assert.deepEqual(parseSogouHtml('', 8), []);
});

// ── 拦截页识别 ──────────────────────────────────────────────────────────────────
await test('looksBlocked：状态码 / 跳到验证页算拦截；查询串里有 verify 或结果标题里有「验证码」不算', async () => {
  assert.equal(looksBlocked({ statusCode: 429, url: 'https://x.com/s?q=1', body: '' }), true);
  assert.equal(looksBlocked({ statusCode: 200, url: 'https://www.sogou.com/antispider/?from=%2Fweb', body: '' }), true);
  assert.equal(looksBlocked({ statusCode: 200, url: 'https://wappass.baidu.com/static/captcha/tuxing_v2.html?ak=1', body: '' }), true, '百度的图形验证码页（wappass）');
  assert.equal(looksBlocked({ statusCode: 200, url: 'https://www.sogou.com/web?query=verify+email', body: '<title>verify email - 搜狗搜索</title>' }), false, '搜 verify 不是拦截');
  const page = '<html><head><title>验证码识别 - 搜狗搜索</title></head></html>';
  assert.equal(looksBlocked({ statusCode: 200, url: 'https://www.sogou.com/web?query=x', body: page }), false, '有结果时标题里的「验证码」不算');
  assert.equal(looksBlocked({ statusCode: 200, url: 'https://www.sogou.com/web?query=x', body: page }, { noResults: true }), true, '一条结果都没有且标题是验证码，才算拦截');
});

// ── 相关性检查 ──────────────────────────────────────────────────────────────────
await test('queryTerms / resultsRelevant：对得上放行，答非所问判不相关，泛词不算数', async () => {
  assert.ok(queryTerms('泽野弘之').includes('弘之'));
  assert.ok(queryTerms('Python asyncio 教程').includes('python'));
  assert.ok(!queryTerms('真希望雨能下不停 歌词').includes('歌词'), '「歌词」太泛，不能拿来对照');
  const good = [{ title: '泽野弘之 - 维基百科', url: 'https://zh.wikipedia.org/wiki/x' }, { title: '作曲家', snippet: '泽野弘之是日本作曲家' }, { title: '无关', url: 'https://a.com' }];
  assert.equal(resultsRelevant('泽野弘之', good), true);
  const junk = [{ title: '中国人民解放军专业技术人才网', url: 'http://81rc.81.cn' }, { title: '知乎 - 有问题，就会有答案' }, { title: '登录到 Canvas' }];
  assert.equal(resultsRelevant('泽野弘之', junk), false);
  assert.equal(resultsRelevant('泽野弘之', []), false, '空结果不算相关');
  assert.equal(resultsRelevant('歌词', junk), true, '搜索词全是泛词时没法判断，放行');
  const urlOnly = [{ title: '首页', url: 'https://www.python.org/' }];
  assert.equal(resultsRelevant('python', urlOnly), true, '网址里出现搜索词也算');
});

// ── 必应 ────────────────────────────────────────────────────────────────────────
await test('bingSearchUrl 走 www.bing.com/search（cn.bing.com 会 301 到首页），不带 cc/mkt', async () => {
  const u = new URL(bingSearchUrl('今天天气'));
  assert.equal(u.hostname, 'www.bing.com');
  assert.equal(u.pathname, '/search');
  assert.equal(u.searchParams.get('q'), '今天天气');
  assert.equal(u.searchParams.get('format'), 'rss');
  assert.ok(!u.searchParams.has('cc') && !u.searchParams.has('mkt'));
  assert.equal(new URL(bingSearchUrl('x', { rss: false })).searchParams.has('format'), false);
  const source = fs.readFileSync(path.join(HERE, '..', 'src', 'web-search.js'), 'utf8');
  assert.ok(!/https:\/\/cn\.bing\.com\/search/.test(source.replace(/\/\/.*$/gm, '')), '代码里不能再请求 cn.bing.com/search');
});

await test('bingSearch：被转到首页要报清楚；答非所问时再试一次，第二次对了就用第二次', async () => {
  const toHome = fakeFetch({ 'www.bing.com': (url) => ({ url: 'https://www.bing.com/?q=x&mkt=zh-CN', body: '<html>首页</html>' }) });
  await assert.rejects(() => bingSearch('今天天气', { maxResults: 8 }, { fetchPage: toHome.fetchPage }), /转到了别的页面/);

  let n = 0;
  const flaky = fakeFetch({ 'www.bing.com': () => ({ body: ++n === 1 ? BING_JUNK_RSS : BING_GOOD_RSS }) });
  const results = await bingSearch('真希望雨能下不停 歌词', { maxResults: 8 }, { fetchPage: flaky.fetchPage });
  assert.equal(flaky.log.length, 2, '第一次答非所问，应再试一次');
  assert.equal(results[0].url, 'https://example.com/a');

  const alwaysJunk = fakeFetch({ 'www.bing.com': () => ({ body: BING_JUNK_RSS }) });
  const weak = await bingSearch('泽野弘之', { maxResults: 8 }, { fetchPage: alwaysJunk.fetchPage });
  assert.equal(weak.length, 3, '一直答非所问时把最后能拿到的交出去，由上一层判断');
  assert.equal(resultsRelevant('泽野弘之', weak), false);
});

await test('baidu 地址：手机版 m.baidu.com/s?word=…，用手机 UA 和更大的读取上限（真实页面约 2.5MB）', async () => {
  const u = new URL(baiduSearchUrl('蓝色大肥鱼是什么梗'));
  assert.equal(u.hostname, 'm.baidu.com');
  assert.equal(u.pathname, '/s');
  assert.equal(u.searchParams.get('word'), '蓝色大肥鱼是什么梗');
  assert.match(BAIDU_MOBILE_UA, /Mobile/);
  const f = fakeFetch({ 'm.baidu.com': () => ({ body: HTML_BAIDU }) });
  const results = await baiduSearch('泽野弘之', { maxResults: 8 }, { fetchPage: f.fetchPage });
  assert.equal(results.length, 5);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].options.userAgent, BAIDU_MOBILE_UA, '百度必须带手机 UA');
  assert.ok(f.calls[0].options.timeoutMs > 0);
  const source = fs.readFileSync(path.join(HERE, '..', 'src', 'web-search.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.ok(!/so360|parse360|www\.so\.com/.test(source), '360 已经整段去掉');
  assert.ok(/BAIDU_PAGE_LIMIT\s*=\s*4000000/.test(source), '读取上限要放大到 400 万字符');
});

await test('baiduSearch / sogouSearch：验证页报 BLOCKED，不当成「没结果」；百度一条都解析不出来也按要验证处理', async () => {
  const blocked = (host) => fakeFetch({ [host]: (url) => ({ url: 'https://www.sogou.com/antispider/?m=1', body: '<title>搜狗搜索</title>' }) });
  await assert.rejects(() => sogouSearch('x', {}, { fetchPage: blocked('www.sogou.com').fetchPage }), (e) => e.code === 'BLOCKED');
  const wappass = fakeFetch({ 'm.baidu.com': () => ({ url: 'https://wappass.baidu.com/static/captcha/tuxing_v2.html?ak=1', body: '<title>百度安全验证</title>' }) });
  await assert.rejects(() => baiduSearch('x', {}, { fetchPage: wappass.fetchPage }), (e) => e.code === 'BLOCKED' && /百度/.test(e.message));
  for (const statusCode of [403, 429, 503]) {
    const f = fakeFetch({ 'm.baidu.com': () => ({ statusCode, body: '' }) });
    await assert.rejects(() => baiduSearch('x', {}, { fetchPage: f.fetchPage }), (e) => e.code === 'BLOCKED', `HTTP ${statusCode}`);
  }
  const noBlocks = fakeFetch({ 'm.baidu.com': () => ({ body: '<html><title>泽野弘之_百度</title><body>改版了，没有结果块</body></html>' }) });
  await assert.rejects(() => baiduSearch('x', {}, { fetchPage: noBlocks.fetchPage }), (e) => e.code === 'BLOCKED', '一条都解析不出来 = 按要验证处理，让上一层歇着');
  const err500 = fakeFetch({ 'm.baidu.com': () => ({ statusCode: 500, body: '' }) });
  await assert.rejects(() => baiduSearch('x', {}, { fetchPage: err500.fetchPage }), (e) => e.code !== 'BLOCKED' && /HTTP 500/.test(e.message));
  const empty = fakeFetch({ 'www.sogou.com': () => ({ body: '<html><title>没有结果 - 搜狗搜索</title></html>' }) });
  assert.deepEqual(await sogouSearch('x', {}, { fetchPage: empty.fetchPage }), [], '正常页面但没结果 = 空数组');
});

// ── DeepSeek key 失效记忆 ───────────────────────────────────────────────────────
await test('DeepSeek 401：记 30 分钟，换了 key 立刻恢复，到点自动失效', async () => {
  const t0 = 1_000_000;
  assert.equal(deepseekKeyCooldown(FAKE_KEY, t0), 0);
  assert.equal(markDeepseekKeyBad(FAKE_KEY, t0), true, '第一次记下来');
  assert.equal(markDeepseekKeyBad(FAKE_KEY, t0 + 1000), false, '冷却期内重复记不算新的（日志只写一次）');
  assert.ok(deepseekKeyCooldown(FAKE_KEY, t0 + 60_000) > 28 * 60_000, '冷却中');
  assert.equal(deepseekKeyCooldown(`${FAKE_KEY}-new`, t0 + 60_000), 0, '换了新 key，指纹对不上，立刻恢复');
  assert.equal(deepseekKeyCooldown(FAKE_KEY, t0 + 31 * 60_000), 0, '30 分钟后自动恢复');
});

await test('DeepSeek 错误信息里不带 key：401 不回显服务端的话，别的状态码去掉 key 片段', async () => {
  const e401 = deepseekHttpError(401, JSON.stringify({ error: { message: `Authentication Fails, key ${FAKE_KEY} is invalid (***abcd)` } }), FAKE_KEY);
  assert.equal(e401.code, 'KEY_INVALID');
  assert.ok(!e401.message.includes(FAKE_KEY) && !e401.message.includes('abcd') && !e401.message.includes('sk-'), e401.message);
  assert.match(e401.message, /失效/);
  assert.match(e401.message, /老大/, '要告诉她下一步可以怎么办');
  assert.ok(!/要老大|必须/.test(e401.message), '用「可以」的口吻，不下命令');
  assert.equal(deepseekHttpError(403, '{}', FAKE_KEY).code, 'KEY_INVALID');
  const e500 = deepseekHttpError(500, JSON.stringify({ error: { message: `server said ${FAKE_KEY} and sk-abcdef123456 and ****wxyz` } }), FAKE_KEY);
  assert.equal(e500.code, 'HTTP_ERROR');
  assert.ok(!e500.message.includes(FAKE_KEY) && !e500.message.includes('abcdef123456') && !e500.message.includes('wxyz'), e500.message);
  assert.ok(!redactSecrets(`k=${FAKE_KEY}`, FAKE_KEY).includes(FAKE_KEY));
  assert.ok(!/钱|费用|token|额度/i.test(e401.message), '不提钱');
});

await test('deepseekSearch：key 在冷却期里直接报 KEY_INVALID，不发请求（不碰网络）', async () => {
  markDeepseekKeyBad(FAKE_KEY);
  const started = Date.now();
  const error = await deepseekSearch('测试', { apiKey: FAKE_KEY, apiKeyEnv: 'DEEPSEEK_API_KEY', baseURL: 'https://127.0.0.1/x' }).catch((e) => e);
  assert.equal(error?.code, 'KEY_INVALID', '冷却期应在校验端点/发请求之前就返回（否则这里会先报内网地址）');
  assert.ok(Date.now() - started < 500);
  assert.ok(!String(error.message).includes(FAKE_KEY));
});

await test('resolveSearchApiKeys：config > 环境变量 > DSH 凭据，相同的值只留一把；冷却中的 key 会被跳过，换下一把', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-dsh-home-kc-'));
  const oldHome = process.env.DSH_HOME;
  const oldKey = process.env.DEEPSEEK_API_KEY;
  try {
    process.env.DSH_HOME = home;
    fs.writeFileSync(path.join(home, '.credentials.yaml'), 'refs:\n  DEEPSEEK_API_KEY: sk-dsh-unit-test-key\n');
    process.env.DEEPSEEK_API_KEY = 'sk-env-unit-test-key';
    const cfg = { apiKey: '', apiKeyEnv: 'DEEPSEEK_API_KEY' };
    assert.deepEqual(resolveSearchApiKeys(cfg).map((x) => x.source), ['env', 'dsh-credentials'], '环境变量那把过期、凭据文件里是新的时，两把都要列出来');
    process.env.DEEPSEEK_API_KEY = 'sk-dsh-unit-test-key';
    assert.deepEqual(resolveSearchApiKeys(cfg).map((x) => x.source), ['env'], '值一样只留一把');
    delete process.env.DEEPSEEK_API_KEY;
    assert.deepEqual(resolveSearchApiKeys({ ...cfg, apiKey: 'sk-literal' }).map((x) => x.source), ['config', 'dsh-credentials']);

    // 两把不同的 key：第一把在冷却期 → 直接用第二把（这里第二把会因为端点是内网地址而报"内网"，说明确实轮到它了）
    process.env.DEEPSEEK_API_KEY = 'sk-env-unit-test-key';
    const probe = { ...cfg, baseURL: 'https://127.0.0.1/x' };
    markDeepseekKeyBad('sk-env-unit-test-key');
    const second = await deepseekSearch('测试', probe).catch((e) => e);
    assert.match(String(second?.message), /内网|本机|禁止/, '第一把冷却中，应该已经轮到凭据文件那把');
    markDeepseekKeyBad('sk-dsh-unit-test-key');
    const none = await deepseekSearch('测试', probe).catch((e) => e);
    assert.equal(none?.code, 'KEY_INVALID', '两把都在冷却期才算 key 失效');
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldHome;
    if (oldKey === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = oldKey;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// ── 整条链路：webSearch（注入页面，不连网）──────────────────────────────────────
await test('webSearch auto：DeepSeek key 失效 → 百度兜底；note 说清楚失效、不带 key；provider 是 baidu', async () => {
  markDeepseekKeyBad(FAKE_KEY); // 模拟刚收到过 401
  const { fetchPage, log } = fakeFetch({ 'm.baidu.com': () => ({ body: HTML_BAIDU }) });
  const out = await webSearch('泽野弘之', { root: os.tmpdir(), config: { apiKey: FAKE_KEY }, fetchPage });
  assert.equal(out.provider, 'baidu');
  assert.equal(out.fallbackFrom, 'deepseek');
  assert.ok(out.results.length >= 3);
  assert.match(out.note, /失效/);
  assert.match(out.note, /百度/);
  assert.ok(!out.note.includes(FAKE_KEY));
  assert.deepEqual([...new Set(log)], ['m.baidu.com'], '百度有结果就不再碰别的引擎');
});

await test('webSearch auto：没配 key → 直接兜底；百度要验证 → 搜狗，且百度之后 30 分钟内不再去敲', async () => {
  const { fetchPage, log } = fakeFetch({
    'm.baidu.com': () => ({ statusCode: 200, url: 'https://wappass.baidu.com/static/captcha/tuxing_v2.html', body: '<title>百度安全验证</title>' }),
    'www.sogou.com': () => ({ body: HTML_SOGOU })
  });
  const first = await webSearch('泽野弘之', { root: os.tmpdir(), deepseekSearch: noKey, fetchPage });
  assert.equal(first.provider, 'sogou');
  assert.match(first.note, /未配置 DeepSeek/);
  assert.match(first.note, /百度用不了/);
  assert.deepEqual(log, ['m.baidu.com', 'www.sogou.com']);
  log.length = 0;
  const second = await webSearch('泽野弘之 作品', { root: os.tmpdir(), deepseekSearch: noKey, fetchPage });
  assert.equal(second.provider, 'sogou');
  assert.deepEqual(log, ['www.sogou.com'], '百度刚要求过验证，歇着，不再请求它');
});

await test('webSearch auto：第一个引擎答非所问 → 换下一个；全都答非所问 → 交出结果但说明对不上', async () => {
  const junkBaidu = BAIDU_JUNK; // 搜「泽野弘之」时，天气页就是答非所问
  const a = fakeFetch({ 'm.baidu.com': () => ({ body: junkBaidu }), 'www.sogou.com': () => ({ body: HTML_SOGOU }) });
  const ok = await webSearch('泽野弘之', { root: os.tmpdir(), deepseekSearch: noKey, fetchPage: a.fetchPage });
  assert.equal(ok.provider, 'sogou', '百度的天气页跟「泽野弘之」对不上，应换搜狗');
  assert.match(ok.note, /对不上/);

  clearSearchCache();
  resetEngineState();
  const b = fakeFetch({
    'm.baidu.com': () => ({ body: junkBaidu }),
    'www.sogou.com': () => ({ body: '<html>搜狗这次没解析出结果</html>' }), // 搜狗解析不出结果
    'www.bing.com': () => ({ body: BING_JUNK_RSS })
  });
  const weak = await webSearch('泽野弘之', { root: os.tmpdir(), deepseekSearch: noKey, fetchPage: b.fetchPage });
  assert.ok(weak.results.length > 0);
  assert.match(weak.note, /对不上|参考/);
});

await test('webSearch auto：每个引擎都连不上 → 抛错，两边的原因都带出来（不带 key）', async () => {
  const dead = async () => { throw new Error('连接被重置'); };
  const error = await webSearch('随便搜搜', { root: os.tmpdir(), config: { apiKey: FAKE_KEY }, fetchPage: dead, deepseekSearch: async () => { throw deepseekHttpError(401, '{}', FAKE_KEY); } }).catch((e) => e);
  assert.ok(error instanceof Error);
  assert.match(error.message, /失效/);
  assert.match(error.message, /百度用不了/);
  assert.match(error.message, /搜狗用不了/);
  assert.match(error.message, /必应用不了/);
  assert.ok(!error.message.includes(FAKE_KEY));
});

await test('webSearch auto：引擎正常回答「没有结果」→ 空结果 + 说明（不抛错）', async () => {
  const { fetchPage } = fakeFetch({
    'm.baidu.com': () => ({ body: baiduPage([]) }), // 百度页面正常但没有结果块 = 按要验证处理，所以这里空结果由搜狗/必应给出
    'www.sogou.com': () => ({ body: '<html></html>' }),
    'www.bing.com': () => ({ body: '<rss><channel></channel></rss>' })
  });
  const out = await webSearch('一个没人搜过的词xyzzy', { root: os.tmpdir(), deepseekSearch: noKey, fetchPage });
  assert.deepEqual(out.results, []);
  assert.match(out.note, /没有搜到结果/);
});

await test('webSearch：可以直接指定 provider（sogou / baidu），不走 DeepSeek 也不试别的；配置里的兜底顺序可改', async () => {
  const { fetchPage, log } = fakeFetch({ 'www.sogou.com': () => ({ body: HTML_SOGOU }), 'm.baidu.com': () => ({ body: HTML_BAIDU }) });
  const viaSogou = await webSearch('泽野弘之', { root: os.tmpdir(), provider: 'sogou', fetchPage, deepseekSearch: async () => assert.fail('不该碰 DeepSeek') });
  assert.equal(viaSogou.provider, 'sogou');
  assert.deepEqual(log, ['www.sogou.com']);
  log.length = 0;
  const viaBaidu = await webSearch('泽野弘之', { root: os.tmpdir(), provider: 'baidu', fetchPage, deepseekSearch: async () => assert.fail('不该碰 DeepSeek') });
  assert.equal(viaBaidu.provider, 'baidu');
  assert.deepEqual(log, ['m.baidu.com']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-search-cfg2-'));
  try {
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ webSearch: { provider: 'baidu', fallbacks: ['bing', 'nope', 'sogou', 'bing', '360', 'so360'] } }));
    const cfg = loadSearchConfig(dir);
    assert.equal(cfg.provider, 'baidu');
    assert.deepEqual(cfg.fallbacks, ['bing', 'sogou'], '兜底顺序可配置，写错的名字（含已去掉的 360）和重复的忽略');
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ webSearch: { provider: '360', fallbacks: [] } }));
    assert.equal(loadSearchConfig(dir).provider, 'auto', '360 已去掉，旧配置写 360 就当自动');
    assert.deepEqual(loadSearchConfig(dir).fallbacks, ['baidu', 'sogou', 'bing'], '默认顺序：百度 → 搜狗 → 必应');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

await test('webSearch：正常结果会缓存（命中缓存时不再抓页面）', async () => {
  const { fetchPage, log } = fakeFetch({ 'm.baidu.com': () => ({ body: HTML_BAIDU }) });
  const opts = { root: os.tmpdir(), deepseekSearch: noKey, fetchPage };
  await webSearch('泽野弘之', opts);
  const n = log.length;
  await webSearch('泽野弘之', opts);
  assert.equal(log.length, n, '第二次应命中缓存');
});

if (failures) {
  console.error(`\n${failures} 项失败`);
  process.exitCode = 1;
} else {
  console.log('\n全部通过');
}
