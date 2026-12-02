// 抖音发作品（2026-11-11 老大「按建议走」：她们自己定发不发、发什么，不用先给老爹看；「内容由AI生成」每次都勾）。
//
// 走创作者中心网页（creator.douyin.com），在她那个 Edge 里自己名字的后台页签上做，做完关掉这个页签。
// 流程照 2026 年还在维护的开源项目整理（调研：TeamWiseFlow/xiaobei、zJay26/douyin-skills、dreammis/social-auto-upload、Laihiujin/Prism 实测记录）：
//   上传页 → 选文件 → 等传完 / 转码完 → 标题 → 正文（#话题：敲 #、输话题、读回、空格）→ 自主声明选「内容由AI生成」并核对 → 谁可以看 → 点一次「发布」→ 核对。
// 规矩：
// - AI 声明勾不上就不发（不是「尽量勾」）。
// - 页面提示「还有上次未发布的」→ 不替她选继续还是放弃，停下来说事实。
// - 要验证（短信、滑块）→ 页面级，停下来，要老爹在窗口里处理；不绕过。
// - 点了「发布」之后结果再不明也不点第二下，只说「不确定，去主页看一眼」。
// - 作品里 @ 人：没有任何项目实测过联想框，先不做（工具挡在外面，照实说）。
// - 不往页面里注入改内容安全策略的脚本（social-auto-upload #307 就是这样把上传弄坏的），只用 CDP 的点、输、选文件。
// 视频要封面时选第一张推荐封面（页面明说「请设置封面后再发布」才选，选好再点一次发布——前一下页面没收，不算重发）。
// 2026-11-12 真页面实测（妹妹的号，老大「开，先试一条」，没发出去）：
//   - 上传页 creator.douyin.com/creator-micro/content/upload?default-tab=3 登着、没有草稿提示；图片框 accept="image/png,image/jpeg,image/jpg,image/bmp,image/webp,image/tif"；页面上有「发布视频 / 发布图文 / 上传图文」字样。
//   - 第一次：传图、标题、正文、点「请选择自主声明」都走通了，卡在声明弹窗里找不到「内容由AI生成」（label.semi-radio / label[class*=radio] 都不对，弹窗结构要再看）→ 照规矩没发。
//   - 之后三次只读探弹窗：DOM.setFileInputFiles 一给文件，页面主线程就卡死（之后 Runtime.evaluate 也不回），像是页面对自动化起了反应；同站的私信页不受影响。没再试。
// 2026-11-12 第二次真发成了（老大「再试一条」）：妹妹的号，1 张图，仅自己可见，作品编号 7707166247468682539。
//   核对：/janus/douyin/creator/pc/work_list 里 status.is_private=true / private_status=1；作品「编辑作品」页「自主声明」那行是「内容由AI生成」（网页详情接口和作品页都不带声明字段，只能在编辑页看）。
//   发之前创作者中心有老大截图那次留的草稿（「你还有上次未发布的图文」），按妈妈2 转的话点了「放弃」。
// ⚠ 2026-11-11 写好时只在假页面上测过；第一次真发要老大点头（发出去是公开的），真发时把下面的定位和回执核对一遍。

import { Browser, CdpError } from './cdp.js';

export const CREATOR_ORIGIN = 'https://creator.douyin.com';
export const uploadUrl = (kind, origin = CREATOR_ORIGIN) => `${origin}/creator-micro/content/upload${kind === 'image' ? '?default-tab=3' : ''}`;
export const PUBLISH_API = /\/web\/api\/media\/aweme\/create(?:_v2)?\//;
export const VISIBILITY = ['公开', '好友可见', '仅自己可见'];

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// ---------- 页面里跑的（序列化进去，不能用外面的变量） ----------

/** 页面现在什么状况：登录、验证、草稿提示、上传进度。 */
export function creatorState() {
  const text = (document.body?.innerText || '').slice(0, 30_000);
  const shown = (el) => { const r = el.getBoundingClientRect();

 return r.width > 2 && r.height > 2; };


  return {
    url: location.href,
    login: /扫码登录|手机号登录|验证码登录/.test(text.slice(0, 3000)) && !document.querySelector('input[type="file"]'),
    // 抖音的页面平时就挂着一个看不见的验证中心 iframe，只认看得见的
    verify: /接收短信验证码|请输入当前手机号收到的短信验证码|拖动滑块|安全验证|身份验证|请完成验证/.test(text) || Boolean([...document.querySelectorAll('[class*="uc_verification_component"],iframe[src*="secsdk-verify"]')].find(shown)),
    draft: /你还有上次未发布的/.test(text),
    uploading: /上传中|转码中|视频处理中|文件解析中/.test(text) || Boolean([...document.querySelectorAll('[role="progressbar"]')].find(shown)),
    failed: (/上传失败|转码失败|发布失败/.exec(text) || [''])[0],
    imagesDone: /已添加\s*\d+\s*张图片|继续添加|编辑图片/.test(text) && !/取消上传/.test(text),
    // 不看 <video> 能不能放：我们在后台页签里做，浏览器不给后台页签加载视频（readyState 一直是 0），看了永远等不到
    videoDone: /重新上传/.test(text) && !/上传中|转码中|视频处理中|文件解析中/.test(text),
    declared: /内容由AI生成/.test(text) && !/请选择自主声明/.test(text),
    needCover: /请设置封面后再发布|封面缺失/.test(text),
    success: /发布成功/.test(text) || /\/content\/manage/.test(location.pathname),
    hasTitle: Boolean(document.querySelector('input[placeholder*="作品标题"]')),
  };
}

/** 文件框：图文认 image，视频认 video。只标记，CDP 那边按标记找。 */
export function markFileInput(kind) {
  const input = [...document.querySelectorAll('input[type="file"]')].find((el) => (el.accept || '').includes(kind));

  if (!input) return false;

  for (const el of document.querySelectorAll('[data-mama-file]')) delete el.dataset.mamaFile;

  input.dataset.mamaFile = '1';

  return true;
}

/** 某个东西的中心点（视口里的）。what：title | editor | declare | publish | ok | radio:文字 | label:文字 */
export function pointOf(what) {
  const center = (el) => { if (!el) return null;

 el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();

 return r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; };

  const byText = (selector, test) => [...document.querySelectorAll(selector)].find((el) => test((el.innerText || '').trim()));

  if (what === 'title') return center(document.querySelector('input[placeholder*="作品标题"]'));
  if (what === 'editor') return center(document.querySelector('[contenteditable="true"][data-slate-editor="true"]') || document.querySelector('.zone-container[contenteditable="true"]'));
  if (what === 'declare') return center(byText('div,span,button', (t) => t === '请选择自主声明'));
  if (what === 'publish') { const b = byText('button', (t) => t === '发布');

 return b && !b.disabled && !/disabled/.test(b.className) ? center(b) : null; }

  // 2026-11-12 老大截图（新版创作者中心）：声明框没有 role=dialog / modal 这种类名保证，按标题「对作品内容添加声明」往上找到装着「确定」的那一层
  const declareBox = () => { let box = [...document.querySelectorAll('div,span,p,h1,h2,h3,h4')].find((el) => (el.innerText || '').trim() === '对作品内容添加声明');

    while (box && ![...box.querySelectorAll('button')].some((b) => (b.innerText || '').trim() === '确定')) box = box.parentElement;

    return box; };

  if (what === 'ok') { const box = declareBox(); const b = box && [...box.querySelectorAll('button')].find((el) => (el.innerText || '').trim() === '确定');

    return b && !b.disabled && !/disabled/.test(b.className) ? center(b) : null; }

  // 视频封面（2026-11-11 照 social-auto-upload / WJZ）：推荐封面第一张（还在「生成中」就不点）→「是否确认应用此封面？」确定 →「设置横封面」那个点暂不设置
  if (what === 'cover') { const title = document.querySelector('[class*="recommendTitle"]'); if (title && /生成中/.test(title.innerText || '')) return null; return center(document.querySelector('[class^="recommendCover-"],[class*=" recommendCover-"]')); }
  if (what === 'cover-ok') { const box = [...document.querySelectorAll('[role="dialog"],[class*="modal"]')].find((el) => /是否确认应用此封面/.test(el.innerText || '')); const b = box && [...box.querySelectorAll('button')].find((el) => (el.innerText || '').trim() === '确定'); return center(b); }
  if (what === 'cover-skip') return center(byText('button', (t) => t === '暂不设置'));
  if (what.startsWith('radio:') || what.startsWith('dot:')) {
    const want = what.slice(what.indexOf(':') + 1), box = declareBox();

    if (!box) return null;

    const leaf = [...box.querySelectorAll('*')].filter((el) => (el.innerText || '').trim() === want).sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0];

    if (!leaf) return null;
    if (what.startsWith('radio:')) return center(leaf);

    let row = leaf; // 整行（截图里是一条浅灰底），圆圈在行的最左边

    while (row.parentElement && row.parentElement !== box && row.getBoundingClientRect().width < 300) row = row.parentElement;

    const r = row.getBoundingClientRect();

    return r.width > 0 ? { x: r.left + 23, y: r.top + r.height / 2 } : null;
  }

  if (what.startsWith('label:')) { const want = what.slice(6);

 return center(byText('label', (t) => t === want)); }

  return null;
}

export function radioChecked(want) {
  // 2026-11-12 新版：不靠类名，看声明框里的预览——没选是「作者声明：此处显示具体的声明内容」，选上变成「作者声明：内容由AI生成」
  let box = [...document.querySelectorAll('div,span,p,h1,h2,h3,h4')].find((el) => (el.innerText || '').trim() === '对作品内容添加声明');

  while (box && ![...box.querySelectorAll('button')].some((b) => (b.innerText || '').trim() === '确定')) box = box.parentElement;

  if (box) return (box.innerText || '').replace(/\s+/g, '').includes(`作者声明：${want}`);

  const label = [...document.querySelectorAll('label.semi-radio, label[class*="radio"]')].find((el) => (el.innerText || '').includes(want)); // 旧版

  return Boolean(label && (/checked/.test(label.className) || label.querySelector('[aria-checked="true"],input:checked')));
}

/** 某个文字的单选（谁可以看）现在选上没有：label 自己或里面的 input / aria 标着选中。 */
export function labelChecked(want) {
  const label = [...document.querySelectorAll('label')].find((el) => (el.innerText || '').trim() === want);

  return Boolean(label && (/checked/.test(label.className) || label.querySelector('input:checked,[aria-checked="true"],[class*="checked"]')));
}

export function editorText() { return (document.querySelector('[contenteditable="true"][data-slate-editor="true"]') || document.querySelector('.zone-container[contenteditable="true"]'))?.innerText || ''; }

export function titleValue() { return document.querySelector('input[placeholder*="作品标题"]')?.value || ''; }

// ---------- 外面 ----------

/** 正文切成普通字和 #话题。 */
export function splitTopics(text) {
  const parts = [];
  let last = 0;

  for (const m of String(text).matchAll(/#([^\s#@＃]{1,30})/g)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });

    parts.push({ topic: m[1] });
    last = m.index + m[0].length;
  }

  if (last < text.length) parts.push({ text: text.slice(last) });

  return parts;
}

/**
 * 发一个作品。返回 { status: 'sent' | 'not-sent' | 'uncertain', id?, reason? }。
 * kind：image | video；files：已经核对过的本机绝对路径。
 */
export async function postWork({ port, name, kind, files, title = '', text = '', visibility = '公开', origin = CREATOR_ORIGIN, connect = Browser.connect, waitScale = 1, uploadTimeoutMs = 600_000 }) {
  const ms = (v) => Math.max(1, Math.round(v * waitScale));
  const browser = await connect(port);
  const tab = await browser.ownTab(name); // 后台页签，不抢到老爹面前
  const responses = [];
  const stop = (reason) => ({ status: 'not-sent', reason });

  try {
    // 发布回执：在回执到页面之前就读下来（发完页面会跳走，事后用 Network.getResponseBody 读不到）。只拦这一个地址，读完原样放行；读失败也放行。
    const pending = new Set();
    await tab.send('Fetch.enable', { patterns: [{ urlPattern: '*/aweme/create*', requestStage: 'Response' }] });
    tab.on('Fetch.requestPaused', async ({ requestId, request }) => {
      pending.add(requestId);
      let json = null;

      try {
        if (PUBLISH_API.test(request.url)) { const body = await tab.send('Fetch.getResponseBody', { requestId }, { timeoutMs: 8000 }); json = JSON.parse(body.base64Encoded ? Buffer.from(body.body, 'base64').toString('utf8') : body.body); }
      } catch { /* 读不到就算了 */ } finally {
        await tab.send('Fetch.continueRequest', { requestId }).catch(() => {});
        pending.delete(requestId);
      }

      if (json) responses.push(json);
    });
    const state = () => tab.evaluate(creatorState);
    // 一直看到 test 成立（或者要验证 / 失败了），最多 timeoutMs
    const waitFor = async (test, timeoutMs) => {
      const end = Date.now() + ms(timeoutMs);

      for (;;) {
        const s = await state().catch(() => null);

        if (s && (s.verify || s.failed || test(s))) return s;
        if (Date.now() >= end) return s;

        await sleep(ms(500));
      }
    };
    // 等到 what 出现就点一下（只点一下）
    const click = async (what, timeoutMs = 8000) => {
      const end = Date.now() + ms(timeoutMs);

      for (;;) {
        const p = await tab.evaluate(pointOf, what).catch(() => null);

        if (p) {
          await tab.clickAt(p.x, p.y);

          return true;
        }

        if (Date.now() >= end) return false;

        await sleep(ms(300));
      }
    };
    const findFileInput = async () => {
      const end = Date.now() + ms(15_000);

      for (;;) {
        if (await tab.evaluate(markFileInput, kind).catch(() => false)) return true;
        if (Date.now() >= end) return false;

        await sleep(ms(500));
      }
    };

    // 1. 上传页
    await tab.goto(uploadUrl(kind, origin));
    let s = await state().catch(() => null);

    if (s?.verify) throw new CdpError('创作者中心要验证（短信或滑块），要老爹在窗口里处理。');
    if (s?.login) return stop('创作者中心没登录（要老爹在这个抖音窗口里登一下创作者中心）。');
    if (s?.draft) return stop('创作者中心里还有上次没发的草稿，没替你选继续还是放弃。要老爹在窗口里看一眼。');

    // 2. 选文件
    const found = await findFileInput();

    if (!found) return stop('上传页上找不到选文件的地方（页面可能改版了）。');

    const { result } = await tab.send('Runtime.evaluate', { expression: 'document.querySelector("[data-mama-file]")' });
    await tab.send('DOM.setFileInputFiles', { files, objectId: result.objectId });

    // 3. 等传完（视频要连着两次都好了才算）
    let ready = 0;
    s = await waitFor((x) => { ready = (kind === 'image' ? x.imagesDone : x.videoDone && !x.uploading) && x.hasTitle ? ready + 1 : 0;

      return ready >= 2; }, uploadTimeoutMs);

    if (s?.verify) throw new CdpError('创作者中心要验证（短信或滑块），要老爹在窗口里处理。');
    if (s?.failed) return stop(`抖音说${s.failed}。`);
    if (ready < 2) return stop(kind === 'image' ? '图片等了很久没传上去。' : '视频等了很久没传完（或者没转码完）。');

    // 4. 标题
    if (title) {
      if (!(await click('title'))) return stop('找不到标题框（页面可能改版了）。');

      await tab.insertText(title);

      if ((await tab.evaluate(titleValue)) !== title) return stop('标题没填进去（框里的字跟你写的不一样），这次没发。');
    }

    // 5. 正文和 #话题
    if (text) {
      if (!(await click('editor'))) return stop('找不到写正文的地方（页面可能改版了）。');

      for (const part of splitTopics(text)) {
        if (part.text) { await tab.insertText(part.text); continue; }

        await tab.insertText('#');
        await tab.insertText(part.topic);
        await sleep(ms(800));
        await tab.key(' ', 'Space', 32);
        await tab.key('Escape', 'Escape', 27);
      }

      const back = (await tab.evaluate(editorText)).replaceAll(/\s+/g, '');
      const missing = splitTopics(text).filter((p) => p.topic && !back.includes(p.topic)).map((p) => `#${p.topic}`);

      if (missing.length > 0) return stop(`话题 ${missing.join(' ')} 没加上，这次没发（字还在框里，页签关了就没了）。`);
    }

    // 6. 自主声明：内容由AI生成（勾不上就不发）
    if (!(await click('declare'))) return stop('页面上找不到「自主声明」（页面可能改版了）。没勾上 AI 声明，这次没发。');
    if (!(await click('radio:内容由AI生成'))) return stop('声明里找不到「内容由AI生成」这一项，这次没发。');

    await sleep(ms(400));

    if (!(await tab.evaluate(radioChecked, '内容由AI生成'))) { await click('dot:内容由AI生成', 2000); await sleep(ms(400)); }
    if (!(await tab.evaluate(radioChecked, '内容由AI生成'))) return stop('「内容由AI生成」没选上，这次没发。');
    if (!(await click('ok'))) return stop('声明框的「确定」点不了，这次没发。');

    s = await waitFor((x) => x.declared, 5000);

    if (!s?.declared) return stop('AI 声明没显示在表单上，这次没发。');

    // 7. 谁可以看
    if (visibility !== '公开') {
      if (!(await click(`label:${visibility}`))) return stop(`找不到「${visibility}」这个选项，这次没发。`);

      await sleep(ms(300));

      // 不是公开的，一定要核对真选上了才发（选不上就成了公开发出去）
      if (!(await tab.evaluate(labelChecked, visibility))) return stop(`「${visibility}」没选上，怕发成公开的，这次没发。`);
    }

    // 8. 发布：只点一次
    if (!(await click('publish', 10_000))) return stop('「发布」按钮点不了（可能还缺封面或者别的必填项）。');

    s = await waitFor((x) => x.success || x.needCover || responses.length > 0, 30_000);

    // 视频要封面：页面明说「请设置封面后再发布」= 刚才那一下没发出去，选好推荐封面再点一次发布（这不算重发）
    if (s?.needCover && kind === 'video' && responses.length === 0) {
      if (!(await click('cover', 60_000))) return stop('抖音要先设封面，推荐封面没出来，这次没发。');

      await click('cover-ok', 8000);
      await click('cover-skip', 3000);

      if (!(await click('publish', 10_000))) return stop('封面选好了，可「发布」按钮点不了，这次没发。');

      s = await waitFor((x) => x.success || responses.length > 0, 30_000);
    }
    let id = '';

    if (responses.length === 0 && pending.size > 0) await sleep(ms(1500)); // 回执还在路上

    for (const json of responses) {
      if (json?.status_code === 0) id ||= String(json.aweme_id || json.item_id || json.aweme?.aweme_id || '');
      else if (json && json.status_code !== undefined) return stop(`抖音没让发：${String(json.status_msg || json.status_code).slice(0, 120)}`);
    }

    if (s?.verify) return { status: 'uncertain', reason: '点了发布以后要验证了（要老爹在窗口里处理）；发没发出去不确定，先别重发。' };
    if (s?.needCover) return stop('抖音要先设封面才能发，这次没发。');
    if (s?.failed) return stop(`抖音说${s.failed}。`);
    if (id || s?.success) return { status: 'sent', id };

    return { status: 'uncertain', reason: '点了发布，可没等到抖音说成没成。先去自己主页看一眼，别重发。' };
  } finally { await tab.closeIfOwn(); browser.close(); }
}
